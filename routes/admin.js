const express = require('express');
const multer = require('multer');
const path = require('path');
const db = require('../database');
const bcrypt = require('bcrypt');
const fileManager = require('../utils/fileManager');
const { isAuthenticated } = require('../middleware/auth');
const axios = require('axios');
const adguardManager = require('../utils/adguardManager');
const router = express.Router();

// Auto-start AdGuard Home on admin load
adguardManager.startAdGuard();

router.use(isAuthenticated);

// Audit Logging Helper
function logAudit(req, action, details) {
    const adminUser = req.session.user ? req.session.user.username : 'Unknown';
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    db.run("INSERT INTO audit_logs (action, details, admin_user, ip_address) VALUES (?, ?, ?, ?)", [action, details, adminUser, ip]);
}

const { getServerStats } = require('../utils/stats');
router.use((req, res, next) => {
    const stats = getServerStats();
    res.locals.diskSpace = stats.disk;
    res.locals.user = req.session.user;
    next();
});

// Security & Identity Management
router.get('/', (req, res) => {
    const db = require('../database');
    db.all('SELECT id, username FROM admins', (err, admins) => {
        db.all('SELECT id, name, interests FROM users', (err, profiles) => {
            res.render('admin', { 
                user: req.session.user, 
                path: '/admin',
                users: admins || [],
                clientProfiles: profiles || []
            });
        });
    });
});

router.post('/add-user', async (req, res) => {
    const { username, password } = req.body;
    const salt = await bcrypt.genSalt(10);
    const hash = await bcrypt.hash(password, salt);
    
    db.run('INSERT INTO admins (username, password) VALUES (?, ?)', [username, hash], (err) => {
        if (!err) logAudit(req, 'Security Management', `Created new admin account: \${username}`);
        res.redirect('/admin');
    });
});

router.post('/delete-user/:id', (req, res) => {
    if (req.params.id == req.session.user.id) return res.redirect('/admin');
    
    db.get('SELECT username FROM admins WHERE id = ?', [req.params.id], (err, row) => {
        const target = row ? row.username : 'Unknown';
        db.run('DELETE FROM admins WHERE id = ?', [req.params.id], (err) => {
            if (!err) logAudit(req, 'Security Management', `Revoked access for admin: \${target}`);
            res.redirect('/admin');
        });
    });
});

router.post('/delete-profile/:id', (req, res) => {
    db.get('SELECT name FROM users WHERE id = ?', [req.params.id], (err, row) => {
        const target = row ? row.name : 'Unknown';
        db.run('DELETE FROM users WHERE id = ?', [req.params.id], (err) => {
            if (!err) logAudit(req, 'Profile Management', `Permanently deleted client profile: \${target}`);
            res.redirect('/admin');
        });
    });
});

// System Health & API Ready Checks
router.get('/api-health', async (req, res) => {
    const { TMDB_API_KEY, TVMAZE_API_KEY } = process.env;
    const https = require('https');

    const checkPing = (url) => new Promise((resolve) => {
        const req = https.get(url, (res) => resolve(res.statusCode === 200))
            .on('error', () => resolve(false));
        req.setTimeout(3000, () => { req.destroy(); resolve(false); });
    });

    const statusMap = {
        tmdb: { name: 'TMDB Discovery', status: 'Issue', details: 'Missing Key' },
        tvmaze: { name: 'TVMaze Trends', status: 'Ready', details: 'Public API' },
        database: { name: 'Local Database', status: 'Ready', details: 'SQLite OK' },
        storage: { name: 'Media Storage', status: 'Ready', details: 'Read/Write OK' }
    };

    // 1. Check TMDB
    if (TMDB_API_KEY) {
        const ok = await checkPing(`https://api.themoviedb.org/3/configuration?api_key=${TMDB_API_KEY}`);
        statusMap.tmdb = ok ? { name: 'TMDB Discovery', status: 'Ready', details: 'Active' } : { name: 'TMDB Discovery', status: 'Offline', details: 'Key Invalid/Down' };
    }

    // 2. Check TVMaze
    const tvOk = await checkPing('https://api.tvmaze.com/shows?limit=1');
    statusMap.tvmaze = tvOk ? { name: 'TVMaze Trends', status: 'Ready', details: 'Active' } : { name: 'TVMaze Trends', status: 'Offline', details: 'Service Down' };

    // 3. Check DB
    try {
        await new Promise((resolve, reject) => db.get("SELECT 1", (err) => err ? reject() : resolve()));
    } catch(e) { statusMap.database = { name: 'Local Database', status: 'Offline', details: 'Error' }; }

    res.json(Object.values(statusMap));
});

// module.exports = router; // Removed redundant export

// 🔞 One-Click Restrict from Client Side
router.post('/movie/toggle-restricted/:filename', async (req, res) => {
    const filename = req.params.filename;
    const db = require('../database');
    
    db.get("SELECT is_adult FROM movies_metadata WHERE filename = ?", [filename], (err, row) => {
        if (err || !row) return res.status(404).json({ success: false });
        
        const newValue = row.is_adult ? 0 : 1;
        db.run("UPDATE movies_metadata SET is_adult = ? WHERE filename = ?", [newValue, filename], (updErr) => {
            if (updErr) return res.status(500).json({ success: false });
            logAudit(req, 'Security Change', `Movie \${filename} restriction set to: \${newValue ? 'Restricted' : 'Public'}`);
            res.json({ success: true, is_adult: !!newValue });
        });
    });
});

// Traffic Tracker Dashboard
router.get('/dashboard', (req, res) => {
    const db = require('../database');
    db.all('SELECT * FROM access_logs ORDER BY accessed_at DESC LIMIT 50', (err, logs) => {
        db.all('SELECT * FROM blocked_ips', (err, blocked) => {
            db.all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100', (err, audit) => {
                res.render('admin_dashboard', { 
                    user: req.session.user, 
                    path: '/admin/dashboard',
                    logs: logs || [],
                    blocked: blocked || [],
                    auditLogs: audit || []
                });
            });
        });
    });
});

router.post('/block-ip', (req, res) => {
    const { ip } = req.body;
    if (ip === '127.0.0.1' || ip === '::1' || ip === 'Localhost') return res.redirect('/admin/dashboard'); // Prevent self network block
    const db = require('../database');
    db.run('INSERT OR IGNORE INTO blocked_ips (ip_address) VALUES (?)', [ip], (err) => {
        if (err) console.error("IP Block error:", err);
        if (global.blockedIpsCache) global.blockedIpsCache.add(ip);
        logAudit(req, 'Network Block', `Blocked IP: \${ip}`);
        res.redirect('/admin/dashboard');
    });
});

router.post('/unblock-ip', (req, res) => {
    const { ip } = req.body;
    const db = require('../database');
    db.run('DELETE FROM blocked_ips WHERE ip_address = ?', [ip], (err) => {
        if (err) console.error("IP Unblock error:", err);
        if (global.blockedIpsCache) global.blockedIpsCache.delete(ip);
        logAudit(req, 'Network Unblock', `Unblocked IP: \${ip}`);
        res.redirect('/admin/dashboard');
    });
});

router.post('/clear-logs', (req, res) => {
    const db = require('../database');
    db.run('DELETE FROM access_logs', (err) => {
        if (err) console.error("Clear logs error:", err);
        logAudit(req, 'System Maintenance', 'Traffic access logs cleared');
        res.redirect('/admin/dashboard');
    });
});

const { startProcessor } = require('../utils/videoProcessor');

// File Management
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, path.join(__dirname, '..', 'storage', 'uploads'));
    },
    filename: function (req, file, cb) {
        const safeName = path.basename(file.originalname);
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

// 🛡️ Ad-Blocker Manager - Admin Only
router.get('/adblock', async (req, res) => {
    try {
        const stats = await adguardManager.getAghStatus();
        const serverIp = req.headers.host.split(':')[0];
        res.render('admin_adblock', { 
            user: req.session.user, 
            path: '/admin/adblock',
            stats: stats,
            serverIp: serverIp
        });
    } catch (e) {
        res.status(500).send(e.message);
    }
});

// Ad-Block-Pro Real Dashboard Proxy (Port 3001)
router.get('/adblock/api/:endpoint', async (req, res) => {
    try {
        const endpoint = req.params.endpoint;
        const axios = require('axios');
        const response = await axios.get(`http://127.0.0.1:3001/control/${endpoint}`, {
            auth: {
                username: 'admin',
                password: 'admin'
            }
        });
        res.json(response.data);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/stats', async (req, res) => {
    try {
        const os = require('os');
        const cpus = os.cpus();
        const load = os.loadavg();
        const cpuLoad = Math.round((load[0] / cpus.length) * 100);
        
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const ramLoad = Math.round((usedMem / totalMem) * 100);
        
        const uptimeSec = os.uptime();
        const hours = Math.floor(uptimeSec / 3600);
        const mins = Math.floor((uptimeSec % 3600) / 60);
        
        res.json({
            cpu: cpuLoad + '%',
            ram: ramLoad + '%',
            temp: 'Normal',
            uptime: `${hours}h ${mins}m`
        });
    } catch (e) {
        res.json({ cpu: '0%', ram: '0%', temp: 'N/A', uptime: '0h 0m' });
    }
});

router.post('/adblock/start', (req, res) => {
    adguardManager.startAdGuard();
    res.redirect('/admin/adblock');
});

router.post('/adblock/stop', (req, res) => {
    adguardManager.stopAdGuard();
    res.redirect('/admin/adblock');
});

router.get('/files', async (req, res) => {
    try {
        const query = req.query.q || '';
        const files = await fileManager.listFiles(query, 'All', true); // Admin sees all
        const formattedFiles = files.map(f => ({
            ...f,
            formattedSize: fileManager.formatBytes(f.size),
            formattedDate: f.createdAt.toLocaleString()
        }));
        res.render('admin_files', { user: req.session.user, files: formattedFiles, query });
    } catch (err) {
        res.render('admin_files', { user: req.session.user, files: [], query: '', error: 'Failed to load files' });
    }
});

// 🔞 Restricted Hub - Admin Only
router.get('/restricted', async (req, res) => {
    try {
        const db = require('../database');
        db.all("SELECT * FROM movies_metadata WHERE is_adult = 1 ORDER BY title ASC", async (err, files) => {
            const enrichedFiles = await Promise.all((files || []).map(async f => {
                let size = 0;
                let date = new Date();
                try {
                    const stats = await fs.promises.stat(path.join(__dirname, '..', 'storage', f.processed_path || f.filename));
                    size = stats.size;
                    date = stats.birthtime;
                } catch(e) {}
                
                return {
                    ...f,
                    formattedSize: fileManager.formatBytes(size),
                    formattedDate: date.toLocaleString()
                };
            }));

            res.render('admin_restricted', { 
                user: req.session.user, 
                path: '/admin/restricted',
                files: enrichedFiles 
            });
        });
    } catch (e) {
        res.status(500).send(e.message);
    }
});

router.post('/upload', (req, res) => {
    upload.single('file')(req, res, function (err) {
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
        
        // Initialize metadata with pending status
        const db = require('../database');
        db.run("INSERT OR IGNORE INTO movies_metadata (filename, title, status) VALUES (?, ?, ?)", 
            [req.file.filename, req.file.filename.split('-').slice(1).join('-'), 'pending'], (dbErr) => {
                if(dbErr) console.error("Upload DB registration error:", dbErr);
                
                logAudit(req, 'Content Upload', `Registered and started processing: \${req.file.filename}`);
                // Trigger background processor
                startProcessor();
                res.redirect('/admin/files');
            });
    });
});

router.post('/delete/:filename', async (req, res) => {
    try {
        await fileManager.deleteFile(req.params.filename);
        logAudit(req, 'Content Deletion', `Permanently deleted file: \${req.params.filename}`);
        res.redirect('/admin/files');
    } catch (e) {
        res.status(500).send(e.message);
    }
});

router.post('/rename/:filename', (req, res) => {
    try {
        let newName = req.body.newName;
        if (!newName) throw new Error('Invalid name');
        if (!newName.endsWith('.mp4')) newName += '.mp4';
        fileManager.renameFile(req.params.filename, newName);
        logAudit(req, 'Content Management', `Renamed \${req.params.filename} -> \${newName}`);
        res.redirect('/admin/files');
    } catch (e) {
        res.status(500).send(e.message);
    }
});

// Live FFmpeg Status API
router.get('/progress', (req, res) => {
    res.json(global.encodingProgress || {});
});


router.get('/stats', (req, res) => {
    res.json(getServerStats());
});

router.post('/cancel/:filename', (req, res) => {
    const filename = req.params.filename;
    
    // Kill the active ffmpeg child process securely
    if (global.activeEncoders && global.activeEncoders[filename]) {
        try { global.activeEncoders[filename].kill('SIGKILL'); } catch(e) {}
    }
    
    // Update database so it stops displaying ENCODING
    const db = require('../database');
    db.run("UPDATE movies_metadata SET status = 'failed' WHERE filename = ?", [filename], err => {
        res.redirect('/admin/files');
    });
});

const metaStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        if (file.fieldname === 'subtitle_file') {
            const subtitleDir = path.join(__dirname, '../storage/subtitles');
            const fs = require('fs');
            if (!fs.existsSync(subtitleDir)) fs.mkdirSync(subtitleDir, { recursive: true });
            cb(null, subtitleDir);
        } else {
            cb(null, path.join(__dirname, '../storage/posters'));
        }
    },
    filename: function (req, file, cb) {
        const safeName = path.basename(file.originalname);
        const prefix = file.fieldname === 'subtitle_file' ? '-sub-' : '-poster-';
        cb(null, Date.now() + prefix + safeName);
    }
});
const uploadMeta = multer({ storage: metaStorage });

router.post('/metadata/:filename', uploadMeta.fields([{ name: 'poster_file', maxCount: 1 }, { name: 'subtitle_file', maxCount: 1 }]), (req, res) => {
    try {
        const title = req.body.title || '';
        const category = req.body.category || 'Uncategorized';
        const clear_poster = req.body.clear_poster === 'on' || req.body.clear_poster === 'true';
        const clear_subtitle = req.body.clear_subtitle === 'on' || req.body.clear_subtitle === 'true';
        
        let poster_url = req.body.poster_url || '';
        let subtitle_path = null;
        
        if (req.files) {
            if (req.files['poster_file']) {
                poster_url = '/posters/' + req.files['poster_file'][0].filename;
            }
            if (req.files['subtitle_file']) {
                subtitle_path = '/storage/subtitles/' + req.files['subtitle_file'][0].filename;
            }
        }
        
        const db = require('../database');
        
        db.get("SELECT poster_url, subtitle_path FROM movies_metadata WHERE filename = ?", [req.params.filename], (err, row) => {
            if (row) {
                const fs = require('fs');
                if (clear_poster || req.files['poster_file']) {
                    if (row.poster_url && row.poster_url.startsWith('/posters/')) {
                        const posterPath = path.join(__dirname, '../storage', row.poster_url);
                        if (fs.existsSync(posterPath)) { try { fs.unlinkSync(posterPath); } catch(e){} }
                    }
                    if (clear_poster && !req.files['poster_file']) poster_url = '';
                }
                
                if (clear_subtitle || req.files['subtitle_file']) {
                    if (row.subtitle_path && row.subtitle_path.startsWith('/storage/subtitles/')) {
                        const subPath = path.join(__dirname, '..', row.subtitle_path);
                        if (fs.existsSync(subPath)) { try { fs.unlinkSync(subPath); } catch(e){} }
                    }
                    if (clear_subtitle && !req.files['subtitle_file']) subtitle_path = ''; // empty means clear
                }
            }
            
            let updateQuery = `UPDATE movies_metadata SET title = ?, category = ?, poster_url = ?`;
            let params = [title, category, poster_url];
            
            if (subtitle_path !== null) {
                if (subtitle_path === '') {
                    updateQuery += `, subtitle_path = NULL`; // Clear it
                } else {
                    updateQuery += `, subtitle_path = ?`;
                    params.push(subtitle_path);
                }
            } else if (clear_subtitle) {
                updateQuery += `, subtitle_path = NULL`;
            }
            
            // Handle 18+ Restricted Flag
            const is_adult = req.body.is_adult === 'on' || req.body.is_adult === 'true' ? 1 : 0;
            updateQuery += `, is_adult = ?`;
            params.push(is_adult);
            
            updateQuery += ` WHERE filename = ?`;
            params.push(req.params.filename);

            db.run(updateQuery, params, err => {
                if (err) console.error("Metadata update error:", err);
                logAudit(req, 'Metadata Update', `Updated metadata/posters for: \${req.params.filename}`);
                res.redirect('/admin/files');
            });
        });
    } catch (e) {
        res.status(500).send(e.message);
    }
});

module.exports = router;
