const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const db = require('../database');

const UPLOADS_DIR = path.join(__dirname, '..', 'storage', 'uploads');
const PROCESSED_DIR = path.join(__dirname, '..', 'storage', 'videos');
const LOG_FILE = path.join(__dirname, '..', 'storage', 'process.log');

let isProcessing = false;

// Real-time tracking stores
global.encodingProgress = {}; 
global.activeEncoders = {};

function logEvent(message) {
    const timestamp = new Date().toISOString();
    const formatted = `[${timestamp}] ${message}\n`;
    console.log(formatted.trim());
    fs.appendFileSync(LOG_FILE, formatted);
}

async function startProcessor() {
    if (isProcessing) return;
    
    db.get("SELECT * FROM movies_metadata WHERE status = 'pending' LIMIT 1", (err, row) => {
        if (err || !row) {
            isProcessing = false;
            return;
        }
        processVideo(row);
    });
}

function processVideo(movie) {
    isProcessing = true;
    const inputPath = path.join(UPLOADS_DIR, movie.filename);
    
    // Generate an absolutely mathematically unique ID based on the filename 
    const crypto = require('crypto');
    const uniqueId = crypto.createHash('md5').update(movie.filename).digest('hex').substring(0, 16);
    
    const movieDir = path.join(PROCESSED_DIR, uniqueId);
    const outputPath = path.join(movieDir, 'video.mp4');

    if (!fs.existsSync(movieDir)) {
        fs.mkdirSync(movieDir, { recursive: true });
    }

    logEvent(`CRITICAL: Starting Processing for ${movie.filename}`);
    logEvent(`INFO: Input - ${inputPath}`);
    logEvent(`INFO: Output - ${outputPath}`);

    db.run("UPDATE movies_metadata SET status = 'processing' WHERE filename = ?", [movie.filename]);

    const ext = path.extname(movie.filename).toLowerCase();

    // 1. MP4 BYPASS (Instant 0 seconds)
    if (ext === '.mp4') {
        fs.copyFileSync(inputPath, outputPath);
        logEvent(`SUCCESS: Bypassed encoding for MP4 ${movie.filename}`);
        db.run("UPDATE movies_metadata SET status = 'ready', processed_path = ? WHERE filename = ?", 
            [`videos/${uniqueId}/video.mp4`, movie.filename], (err) => {
                try { fs.unlinkSync(inputPath); logEvent(`CLEANUP: Deleted original raw file ${movie.filename}`); } catch (e) {}
                isProcessing = false;
                startProcessor();
            });
        return;
    }

    // 2. ULTRA-FAST MKV CONVERSION (Just changes the box, keeps video raw)
    const ffmpegArguments = [
        '-i', inputPath,
        '-c', 'copy',        // Skip ALL encoding (Video AND Audio)! Instantly rip streams raw.
        '-movflags', '+faststart', // FORCE the media index to the start of the file for instant Web/Mobile playback
        '-y',
        outputPath
    ];

    const ffmpeg = spawn('ffmpeg', ffmpegArguments);

    global.encodingProgress[movie.filename] = { percent: 0 };
    global.activeEncoders[movie.filename] = ffmpeg;
    let durationSeconds = 0;

    ffmpeg.stderr.on('data', (data) => {
        const output = data.toString();
        
        // Catch total duration
        const durationMatch = output.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
        if (durationMatch) {
            durationSeconds = (parseInt(durationMatch[1]) * 3600) + (parseInt(durationMatch[2]) * 60) + parseFloat(durationMatch[3]);
        }

        // Catch current progress time
        const timeMatch = output.match(/time=(\d+):(\d+):(\d+\.\d+)/);
        if (timeMatch && durationSeconds > 0) {
            const currentSeconds = (parseInt(timeMatch[1]) * 3600) + (parseInt(timeMatch[2]) * 60) + parseFloat(timeMatch[3]);
            let percent = Math.floor((currentSeconds / durationSeconds) * 100);
            if (percent > 100) percent = 100;
            if (global.encodingProgress[movie.filename]) {
                global.encodingProgress[movie.filename].percent = percent;
            }
        }
    });

    ffmpeg.on('close', (code) => {
        delete global.encodingProgress[movie.filename];
        delete global.activeEncoders[movie.filename];

        if (code === 0) {
            logEvent(`SUCCESS: Processed ${movie.filename} to ${uniqueId}/video.mp4`);
            db.run("UPDATE movies_metadata SET status = 'ready', processed_path = ? WHERE filename = ?", 
                [`videos/${uniqueId}/video.mp4`, movie.filename], (err) => {
                    if (fs.existsSync(inputPath)) {
                        try {
                            fs.unlinkSync(inputPath);
                            logEvent(`CLEANUP: Deleted original raw file ${movie.filename}`);
                        } catch (e) {
                            logEvent(`WARNING: Failed to delete raw file: ${e.message}`);
                        }
                    }
                    isProcessing = false;
                    startProcessor();
                });
        } else {
            logEvent(`ERROR: FFmpeg failed (code ${code}) for ${movie.filename}`);
            db.run("UPDATE movies_metadata SET status = 'failed' WHERE filename = ?", [movie.filename]);
            isProcessing = false;
            startProcessor();
        }
    });

    ffmpeg.on('error', (err) => {
        delete global.encodingProgress[movie.filename];
        delete global.activeEncoders[movie.filename];
        logEvent(`CRITICAL ERROR: ${err.message}`);
        db.run("UPDATE movies_metadata SET status = 'failed' WHERE filename = ?", [movie.filename]);
        isProcessing = false;
        startProcessor();
    });
}

module.exports = { startProcessor };
