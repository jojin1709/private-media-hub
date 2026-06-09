const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcrypt');

const dbPath = path.join(__dirname, 'database.sqlite');
const initialAdminUsername = process.env.ADMIN_USERNAME || 'admin';
const initialAdminPassword = process.env.ADMIN_PASSWORD || 'change-me-now';

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('Error opening database', err.message);
    } else {
        console.log('Connected to the SQLite database.');
        db.run('PRAGMA foreign_keys = ON;', (err) => {
            if (err) console.error('Pragma error:', err);
        });
        
        // Create Admins table
        db.run(`CREATE TABLE IF NOT EXISTS admins (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE,
            password TEXT
        )`, (err) => {
            if (!err) {
                // Create the first admin on a new database.
                const salt = bcrypt.genSaltSync(10);
                const hash = bcrypt.hashSync(initialAdminPassword, salt);
                db.run('INSERT OR IGNORE INTO admins (username, password) VALUES (?, ?)', [initialAdminUsername, hash]);
            }
        });

        // Create Client Users table (profiles) with dynamic migration check
        db.run(`CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`, (err) => {
            if (!err) {
                db.all("PRAGMA table_info(users)", (err, rows) => {
                    const columns = rows.map(r => r.name);
                    // If old 'username' column exists instead of 'name', rename or drop/recreate
                    if (columns.includes('username') && !columns.includes('name')) {
                        console.log("Migrating users table to profile schema...");
                        db.run("DROP TABLE users", () => {
                            db.run(`CREATE TABLE users (
                                id INTEGER PRIMARY KEY AUTOINCREMENT,
                                name TEXT UNIQUE,
                                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                            )`);
                        });
                    }
                });
            }
        });

        // Create Access Logs table
        db.run(`CREATE TABLE IF NOT EXISTS access_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ip_address TEXT,
            user_agent TEXT,
            method TEXT,
            path TEXT,
            accessed_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        // Create Blocked IPs table
        db.run(`CREATE TABLE IF NOT EXISTS blocked_ips (
            ip_address TEXT PRIMARY KEY,
            blocked_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`, () => {
             // Populate cache memory
             global.blockedIpsCache = new Set();
             db.all("SELECT ip_address FROM blocked_ips", (err, rows) => {
                 if (rows) rows.forEach(r => global.blockedIpsCache.add(r.ip_address));
             });
        });

        // Create Movies Metadata table
        db.run(`CREATE TABLE IF NOT EXISTS movies_metadata (
            filename TEXT PRIMARY KEY,
            title TEXT,
            poster_url TEXT,
            subtitle_path TEXT,
            category TEXT DEFAULT 'Uncategorized',
            status TEXT DEFAULT 'ready',
            processed_path TEXT
        )`, (err) => {
            if (!err) {
                // Check if existing table needs columns (for migrations)
                db.all("PRAGMA table_info(movies_metadata)", (err, rows) => {
                    const columns = rows.map(r => r.name);
                    if (!columns.includes('status')) {
                        db.run("ALTER TABLE movies_metadata ADD COLUMN status TEXT DEFAULT 'ready'");
                    }
                    if (!columns.includes('processed_path')) {
                        db.run("ALTER TABLE movies_metadata ADD COLUMN processed_path TEXT");
                    }
                    if (!columns.includes('subtitle_path')) {
                        db.run("ALTER TABLE movies_metadata ADD COLUMN subtitle_path TEXT");
                    }
                    if (!columns.includes('is_adult')) {
                        db.run("ALTER TABLE movies_metadata ADD COLUMN is_adult INTEGER DEFAULT 0");
                    }
                });
            }
        });

        // Create API Cache table (for persistent external metadata)
        db.run(`CREATE TABLE IF NOT EXISTS api_cache (
            cache_key TEXT PRIMARY KEY,
            data TEXT,
            expires_at DATETIME
        )`);

        // Create Audit Logs table
        db.run(`CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            action TEXT,
            details TEXT,
            admin_user TEXT,
            ip_address TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);
    }
});

module.exports = db;
