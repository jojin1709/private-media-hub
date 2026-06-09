require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const db = require('./database');

const authRoutes = require('./routes/auth');
const filesRoutes = require('./routes/files');

const adminRoutes = require('./routes/admin');
const externalRoutes = require('./routes/external');

const app = express();
app.set('trust proxy', true);
const PORT = process.env.PORT || 3000;

// Setup EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.urlencoded({ extended: true, limit: '10gb' }));
app.use(express.json({ limit: '10gb' }));

// Static File Middleware Priority
const fs = require('fs');
const postersDir = path.join(__dirname, 'storage', 'posters');
const videosDir = path.join(__dirname, 'storage', 'videos');
const uploadsDir = path.join(__dirname, 'storage', 'uploads');
const subtitlesDir = path.join(__dirname, 'storage', 'subtitles');

if (!fs.existsSync(postersDir)) fs.mkdirSync(postersDir, { recursive: true });
if (!fs.existsSync(videosDir)) fs.mkdirSync(videosDir, { recursive: true });
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
if (!fs.existsSync(subtitlesDir)) fs.mkdirSync(subtitlesDir, { recursive: true });

app.use('/storage', express.static(path.join(__dirname, 'storage')));
app.use('/posters', express.static(postersDir));
app.use(express.static(path.join(__dirname, 'public')));

// IP Blocking and Logging Middleware
app.use((req, res, next) => {
    let rawIp = req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.ip || req.connection.remoteAddress || 'Unknown';
    if (rawIp.includes(',')) rawIp = rawIp.split(',')[0].trim();
    if (rawIp === '::1' || rawIp === '::ffff:127.0.0.1' || rawIp === '127.0.0.1') rawIp = 'Localhost';
    
    const ip = rawIp;
    
    // Check if IP is in global blocked cache explicitly
    if (global.blockedIpsCache && global.blockedIpsCache.has(ip)) {
        return res.status(403).send('Your IP has been permanently blocked from accessing this Jojin Stream server.');
    }

    // Skip static files to reduce heavy SQL noise
    if (req.path.startsWith('/css') || req.path.includes('.')) return next();

    // Log the request safely into the database
    if (req.method === 'GET' || req.method === 'POST') {
        db.run('INSERT INTO access_logs (ip_address, user_agent, method, path) VALUES (?, ?, ?, ?)', 
            [ip, req.headers['user-agent'] || 'Unknown', req.method, req.path], (err) => {
                if (err) console.error("Access log fault:", err);
            });
    }
    
    next();
});

const { exec } = require('child_process');
const util = require('util');
const execPromise = util.promisify(exec);

let cachedDiskSpace = { free: '...', percent: 0 };
let lastDiskCheck = 0;

// Disk Space OS Monitor Middleware
app.use(async (req, res, next) => {
    if (Date.now() - lastDiskCheck > 60000) {
        try {
            const isWin = process.platform === 'win32';
            if (isWin) {
                const { stdout } = await execPromise('wmic logicaldisk where "DeviceID=\'C:\'" get FreeSpace,Size /value');
                const lines = stdout.trim().split('\n');
                let free = 0, size = 0;
                lines.forEach(line => {
                    if (line.startsWith('FreeSpace=')) free = parseInt(line.split('=')[1]);
                    if (line.startsWith('Size=')) size = parseInt(line.split('=')[1]);
                });
                if (size > 0) {
                    const freeGB = (free / (1024 * 1024 * 1024)).toFixed(1) + 'GB';
                    const usedPercent = Math.round(((size - free) / size) * 100);
                    cachedDiskSpace = { free: freeGB, percent: usedPercent };
                    lastDiskCheck = Date.now();
                }
            } else {
                const { stdout } = await execPromise('df -h /');
                const lines = stdout.trim().split('\n');
                if (lines.length > 1) {
                    const parts = lines[1].trim().split(/\s+/);
                    if (parts.length >= 5) {
                        cachedDiskSpace = { free: parts[3], percent: parseInt(parts[4].replace('%', '')) };
                        lastDiskCheck = Date.now();
                    }
                }
            }
        } catch (e) { 
            console.error("Disk stat error:", e);
            // Fallback for local dev if commands fail
            cachedDiskSpace = { free: '100GB', percent: 10 };
            lastDiskCheck = Date.now();
        }
    }
    res.locals.diskSpace = cachedDiskSpace;
    next();
});

app.use(session({
    secret: process.env.SESSION_SECRET || 'bugbounty_secret_key_123!@#',
    resave: false,
    saveUninitialized: false,
    cookie: { 
        secure: false, // Must be false for HTTP connections (localhost / LAN IP)
        maxAge: 24 * 60 * 60 * 1000 // 24 hours
    } 
}));

const fileManager = require('./utils/fileManager');

app.get('/api/local/movies', async (req, res) => {
    try {
        const files = await fileManager.listFiles('', 'All');
        res.json(files);
    } catch (err) {
        res.status(500).json([]);
    }
});

// Routes
app.use('/', authRoutes);
app.use('/files', filesRoutes);

app.use('/admin', adminRoutes);
app.use('/api/external', externalRoutes);

// Fire TV Guide
app.get('/firetv', (req, res) => {
    res.render('firetv', { user: req.session.user });
});



const { 
    fetchLatestMovies, 
    fetchMovieGlu, 
    fetchTrending, 
    fetchLatestReleases, 
    searchExternal,
    fetchHBOMax,
    fetchOTTDiscovery,
    fetchNetflixDiscovery,
    fetchStreamingDiscovery
} = require('./utils/externalApi');

// API search for client side
app.get('/api/search/smart', async (req, res) => {
    const query = req.query.q;
    const isAdmin = !!req.session.user;
    if (!query) return res.json([]);

    try {
        const { listFiles } = require('./utils/fileManager');
        const { searchExternal } = require('./utils/externalApi');

        const [localResults, onlineResults] = await Promise.all([
            listFiles(query, 'All', isAdmin),
            searchExternal(query, isAdmin).catch(() => [])
        ]);

        const merged = [
            ...localResults.map(m => ({ ...m, source: 'local' })),
            ...onlineResults.map(m => ({ ...m, source: 'online' }))
        ];

        res.json(merged);
    } catch (e) {
        console.error("Smart Search Error:", e);
        res.status(500).json({ error: e.message });
    }
});

// Search Suggestions (Type-ahead)
app.get('/api/search/suggestions', async (req, res) => {
    try {
        const query = req.query.q || '';
        if (!query || query.length < 2) return res.json([]);
        
        const { listFiles } = require('./utils/fileManager');
        const { searchExternal } = require('./utils/externalApi');

        const [local, online] = await Promise.all([
            listFiles(query, 'All', true),
            searchExternal(query, false).catch(() => [])
        ]);

        const suggestions = [
            ...local.slice(0, 5).map(f => ({ title: f.title, source: 'local' })),
            ...online.slice(0, 5).map(m => ({ title: m.title, source: 'online' }))
        ];
        
        // Remove duplicates by title
        const unique = [];
        const seen = new Set();
        suggestions.forEach(s => {
            const low = s.title.toLowerCase().trim();
            if (!seen.has(low)) {
                seen.add(low);
                unique.push(s);
            }
        });

        res.json(unique.slice(0, 8));
    } catch (err) {
        res.json([]);
    }
});

// Backward compatibility (Old endpoint redirect to new logic)
app.get('/api/search', (req, res) => {
    res.redirect(`/api/search/smart?q=${encodeURIComponent(req.query.q || '')}`);
});

// Home route
app.get('/', async (req, res) => {
    try {
        const category = req.query.category || 'All';
        const files = await fileManager.listFiles('', category);
        const formattedFiles = files.map(f => ({
            ...f,
            formattedSize: fileManager.formatBytes(f.size),
            formattedDate: f.createdAt.toLocaleString()
        }));
        
        const selectedLang = req.query.lang || "all";
        
        // Parallel fetch for discovery sections (Including new HBO Content)
    const [
        externalMovies, 
        movieGluMovies, 
        trending, 
        latest, 
        hboMovies, 
        ottMovies, 
        netflixMovies, 
        streamingMovies,
        malayalamMovies
    ] = await Promise.all([
        fetchLatestMovies(selectedLang).catch(() => []),
        fetchMovieGlu().catch(() => []),
        fetchTrending().catch(() => []), 
        fetchLatestReleases().catch(() => []),
        fetchHBOMax().catch(() => []),
        fetchOTTDiscovery().catch(() => []),
        fetchNetflixDiscovery().catch(() => []),
        fetchStreamingDiscovery().catch(() => []),
        fetchMalayalamLatest().catch(() => [])
    ]);

    res.render('index', { 
        user: req.session.user, 
        movies: formattedFiles, 
        currentCategory: category, 
        externalMovies, 
        movieGluMovies, 
        trending,
        latest,
        hboMovies,
        ottMovies,
        netflixMovies,
        streamingMovies,
        malayalamMovies,
        selectedLang 
    });
    } catch (err) {
        console.error(err);
        res.render('index', { 
            user: req.session.user, 
            movies: [], 
            error: 'Failed to load movies', 
            currentCategory: 'All', 
            externalMovies: [], 
            movieGluMovies: [], 
            trending: [],
            latest: [],
            hboMovies: [],
            selectedLang: 'all' 
        });
    }
});

// User Management API
app.get('/api/users', (req, res) => {
    db.all("SELECT name, interests FROM users ORDER BY created_at DESC", (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

app.post('/api/users', (req, res) => {
    const { name, interests } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required' });
    
    db.run("INSERT OR IGNORE INTO users (name, interests) VALUES (?, ?)", [name.trim(), interests ? interests.trim() : ''], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, name: name.trim() });
    });
});

app.delete('/api/users/:name', (req, res) => {
    const { name } = req.params;
    db.run("DELETE FROM users WHERE name = ?", [name], (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
    });
});

app.get('/watch/:filename', (req, res) => {
    const filename = req.params.filename;
    db.get('SELECT * FROM movies_metadata WHERE filename = ?', [filename], (err, row) => {
        res.render('player', { user: req.session.user, filename, movie: row || {} });
    });
});

// External Player Hook
app.get('/player', async (req, res) => {
    if (req.query.external === '1') {
        const { fetchRecommendations } = require('./utils/externalApi');
        const recommendations = await fetchRecommendations(req.query.tmdb, req.query.type || 'movie').catch(() => []);
        
        res.render('player', { 
            user: req.session.user, 
            filename: req.query.title || 'Online Stream', 
            movie: {}, 
            externalUrl: req.query.url, 
            query: req.query,
            recommendations: recommendations
        });
    } else {
        res.redirect('/');
    }
});

// 404 Handler - MUST BE LAST
app.use((req, res) => {
    res.status(404).render('404', { user: req.session.user, path: '' });
});

// 500 Global Error Handler
app.use((err, req, res, next) => {
    console.error("Global Error Caught:", err.stack);
    res.status(500).render('500', { 
        user: req.session ? req.session.user : null, 
        error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message
    });
});

const { startProcessor } = require('./utils/videoProcessor');
const { startAdGuard } = require('./utils/adguardManager');

const server = app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
    // Boot the video processor queue
    startProcessor();
    // Boot the Ad-Blocker Hub
    startAdGuard();
});

// Support large file uploads (10GB+) by increasing timeouts
server.timeout = 60 * 60 * 1000; // 60 mins
server.keepAliveTimeout = 60 * 1000; // 1 min keep alive
server.headersTimeout = 65 * 1000; // slightly more than keepAlive
server.requestTimeout = 60 * 60 * 1000; // 60 mins
