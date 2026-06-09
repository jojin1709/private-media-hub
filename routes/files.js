const express = require('express');
const fileManager = require('../utils/fileManager');
const multer = require('multer');
const path = require('path');
const { startProcessor } = require('../utils/videoProcessor');

// File Management Storage (Duplicate logic for isolation or utility)
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, path.join(__dirname, '../storage/uploads'));
    },
    filename: function (req, file, cb) {
        const safeName = path.basename(file.originalname).replace(/[^a-z0-9.]/gi, '_');
        cb(null, Date.now() + '-' + safeName);
    }
});

const upload = multer({ 
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 * 1024 }, // 10GB limit
    fileFilter: function (req, file, cb) {
        const ext = path.extname(file.originalname).toLowerCase();
        const allowed = ['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv'];
        if (allowed.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only video files (MP4, MKV, etc.) are allowed.'));
        }
    }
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
} = require('../utils/externalApi');

const router = express.Router();

router.get('/', async (req, res) => {
    try {
        const query = req.query.q || '';
        const category = req.query.category || 'All';
        const isAdmin = !!req.session.user;
        
        // Fetch local files
        const files = await fileManager.listFiles(query, category, isAdmin);

        // Enrich local files with posters (Limit to first 30)
        const enrichedFiles = await Promise.all(files.slice(0, 30).map(async (f) => {
            const cleanTitle = (f.name || '').split('-').slice(1).join('-').split('.')[0].replace(/_/g, ' ') || 'Untitled';
            let poster = 'https://via.placeholder.com/150x225?text=Local+Movie';
            
            try {
                if (cleanTitle.length > 2 && cleanTitle !== 'Untitled') {
                    const searchRes = await searchExternal(cleanTitle, isAdmin).catch(() => []);
                    if (searchRes && searchRes.length > 0) {
                        poster = searchRes[0].poster;
                    }
                }
            } catch (e) {
                console.warn(`Metadata lookup failed for ${cleanTitle}`);
            }

            return {
                ...f,
                title: cleanTitle,
                poster: poster,
                formattedSize: fileManager.formatBytes(f.size),
                formattedDate: f.createdAt.toLocaleString()
            };
        }));

        // Handle the rest without enrichment if there are more than 30
        if (files.length > 30) {
            files.slice(30).forEach(f => {
                enrichedFiles.push({
                    ...f,
                    title: (f.name || '').split('-').slice(1).join('-').split('.')[0].replace(/_/g, ' '),
                    poster: 'https://via.placeholder.com/150x225?text=Movie',
                    formattedSize: fileManager.formatBytes(f.size),
                    formattedDate: f.createdAt.toLocaleString()
                });
            });
        }
        const selectedLang = req.query.lang || "all";

        // Fetch local files with the same query
        const localFiles = await fileManager.listFiles(query, category, isAdmin);

        // Parallel fetch for discovery sections (Unify with Home)
        const [trending, latest, hboMovies, ottMovies, netflixMovies, streamingMovies, onlineResults] = await Promise.all([
            fetchTrending().catch(() => []), 
            fetchLatestReleases().catch(() => []),
            fetchHBOMax().catch(() => []),
            fetchOTTDiscovery().catch(() => []),
            fetchNetflixDiscovery().catch(() => []),
            fetchStreamingDiscovery().catch(() => []),
            query ? searchExternal(query, isAdmin).catch((e) => { console.error("Search Error:", e.message); return []; }) : Promise.resolve([])
        ]);

        // Merge results: Local first, then online
        const searchResults = [
            ...localFiles.map(f => ({ 
                ...f, 
                source: 'local',
                poster: f.poster_url || 'https://via.placeholder.com/150x225?text=' + encodeURIComponent(f.title)
            })),
            ...onlineResults.map(m => ({ ...m, source: 'online' }))
        ];

        if (query) console.log(`Smart search for "${query}" found \${localFiles.length} local and \${onlineResults.length} online results.`);

        if (query) console.log(`Search for "${query}" returned \${searchResults ? searchResults.length : 0} results.`);

        res.render('files', { 
            user: req.session.user, 
            files: enrichedFiles, 
            query, 
            currentCategory: category,
            trending,
            latest,
            hboMovies,
            ottMovies,
            netflixMovies,
            streamingMovies,
            searchResults, // New global results section
            selectedLang
        });
    } catch (err) {
        console.error("Catalog Error:", err);
        res.render('files', { 
            user: req.session.user, 
            files: [], 
            query: '', 
            error: 'Failed to load movie catalog', 
            currentCategory: 'All',
            trending: [],
            latest: [],
            hboMovies: [],
            selectedLang: 'all'
        });
    }
});

router.get('/download/:filename', async (req, res) => {
    const filepath = await fileManager.getSafePath(req.params.filename);
    res.download(filepath, (err) => {
        if (err && !res.headersSent) {
            console.error('Download error:', err);
            res.status(404).send('File not found or access denied.');
        }
    });
});

router.get('/stream/:filename', async (req, res) => {
    // res.sendFile automatically handles byte-range requests elegantly
    const filepath = await fileManager.getSafePath(req.params.filename);
    res.sendFile(filepath, (err) => {
        if (err && !res.headersSent) {
            console.error('Stream error:', err);
            res.status(404).send('File not found or access denied.');
        }
    });
});

router.post('/upload', (req, res) => {
    upload.single('file')(req, res, function (err) {
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        
        const db = require('../database');
        db.run("INSERT OR IGNORE INTO movies_metadata (filename, title, status) VALUES (?, ?, ?)", 
            [req.file.filename, req.file.filename.split('-').slice(1).join('-'), 'pending'], (dbErr) => {
                if(dbErr) console.error("Gallery Upload DB error:", dbErr);
                startProcessor();
                res.redirect('/files');
            });
    });
});

module.exports = router;
