const fs = require('fs');
const path = require('path');

const STORAGE_DIR = process.env.STORAGE_DIR || path.join(__dirname, '..', 'storage');
const UPLOADS_DIR = path.join(__dirname, '..', 'storage', 'uploads');

// Ensure storage directory exists
if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

async function getSafePath(filename) {
    const safeBasename = path.basename(filename);
    
    return new Promise((resolve) => {
        const db = require('../database');
        db.get("SELECT processed_path, status FROM movies_metadata WHERE filename = ?", [safeBasename], (err, row) => {
            if (row && row.status === 'ready' && row.processed_path) {
                // If it's a relative path in DB, join it with STORAGE_DIR
                resolve(path.join(STORAGE_DIR, row.processed_path));
            } else {
                resolve(path.join(UPLOADS_DIR, safeBasename));
            }
        });
    });
}

function listFiles(query = '', category = 'All', isAdmin = false) {
    return new Promise((resolve, reject) => {
        const db = require('../database');
        
        let sql = 'SELECT * FROM movies_metadata WHERE 1=1';
        const params = [];

        if (!isAdmin) {
            sql += ' AND is_adult = 0';
        }

        if (query) {
            sql += ' AND (title LIKE ? OR filename LIKE ?)';
            params.push(`%\${query}%`, `%\${query}%`);
        }

        if (category && category !== 'All') {
            sql += ' AND category = ?';
            params.push(category);
        }

        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            
            // 1. Group and Deduplicate by Normalized Title
            const titleMap = new Map();
            (rows || []).forEach(meta => {
                // If title exists, use it. Otherwise, clean up the filename.
                let cleanTitle = (meta.title || '').trim().toLowerCase();
                if (!cleanTitle) {
                    // Remove timestamp prefixes (e.g., 1712912345-) and extensions
                    cleanTitle = meta.filename
                        .replace(/^\d+-/, '') // Remove leading numbers and dash
                        .replace(/\.[^/.]+$/, '') // Remove extension
                        .replace(/[._]/g, ' ') // Replace dots/underscores with spaces
                        .trim().toLowerCase();
                }

                const existing = titleMap.get(cleanTitle);
                
                // Fetch stats to compare sizes
                let stats = { size: 0, birthtime: new Date(), mtime: new Date() };
                try {
                    const filePath = meta.status === 'ready' 
                        ? path.join(STORAGE_DIR, meta.processed_path || '')
                        : path.join(UPLOADS_DIR, meta.filename);
                    if (fs.existsSync(filePath)) stats = fs.statSync(filePath);
                } catch (e) {}

                meta._temp_stats = stats;

                // Keep the one with metadata title or the largest file size
                if (!existing || stats.size > existing._temp_stats.size || (meta.title && !existing.title)) {
                    titleMap.set(cleanTitle, meta);
                }
            });

            const uniqueRows = Array.from(titleMap.values());

            const result = uniqueRows.map(meta => {
                const stats = meta._temp_stats;
                return {
                    name: meta.filename,
                    size: stats.size,
                    createdAt: stats.birthtime,
                    modifiedAt: stats.mtime,
                    title: meta.title || meta.filename,
                    poster_url: meta.poster_url || '',
                    subtitle_path: meta.subtitle_path || '',
                    category: meta.category || 'Uncategorized',
                    status: meta.status || 'ready',
                    processed_path: meta.processed_path,
                    is_adult: meta.is_adult || 0
                };
            });

            resolve(result.sort((a,b) => b.createdAt - a.createdAt));
        });
    });
}

function formatBytes(bytes, decimals = 2) {
    if (!+bytes) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

async function deleteFile(filename) {
    const filepath = await getSafePath(filename);
    if (fs.existsSync(filepath)) {
        fs.unlinkSync(filepath);
    }
    // Cleanup metadata and associated assets
    const db = require('../database');
    db.get("SELECT poster_url, subtitle_path FROM movies_metadata WHERE filename = ?", [filename], (err, row) => {
        if (row) {
            // Delete associated poster if it's a local file
            if (row.poster_url && row.poster_url.startsWith('/posters/')) {
                const posterPath = path.join(__dirname, '..', 'storage', row.poster_url);
                if (fs.existsSync(posterPath)) {
                    try { fs.unlinkSync(posterPath); } catch (e) { console.error(e); }
                }
            }
            // Delete associated subtitle if it's a local file
            if (row.subtitle_path && row.subtitle_path.startsWith('/storage/subtitles/')) {
                const subPath = path.join(__dirname, '..', row.subtitle_path);
                if (fs.existsSync(subPath)) {
                    try { fs.unlinkSync(subPath); } catch (e) { console.error(e); }
                }
            }
        }
        db.run("DELETE FROM movies_metadata WHERE filename = ?", [filename]);
    });
}

async function renameFile(oldName, newName) {
    const oldPath = await getSafePath(oldName);
    const newPath = path.join(path.dirname(oldPath), path.basename(newName));
    
    if (!fs.existsSync(oldPath)) throw new Error('Original file not found');
    fs.renameSync(oldPath, newPath);
    
    // Update metadata filename
    const db = require('../database');
    db.run("UPDATE movies_metadata SET filename = ? WHERE filename = ?", [newName, oldName]);
}

module.exports = {
    STORAGE_DIR,
    getSafePath,
    listFiles,
    formatBytes,
    deleteFile,
    renameFile
};
