const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const isWin = os.platform() === 'win32';
const BIN_NAME = isWin ? 'AdGuardHome.exe' : 'AdGuardHome_bin';
const AGH_PATH = path.join(__dirname, '..', 'bin', BIN_NAME);
const BIN_DIR = path.join(__dirname, '..', 'bin');

let aghProcess = null;

async function isPortInUse(port) {
    return new Promise((resolve) => {
        const cmd = isWin ? `netstat -ano | findstr :${port}` : `netstat -tulpn | grep :${port}`;
        exec(cmd, (err, stdout) => {
            resolve(!!stdout);
        });
    });
}

function startAdGuard() {
    if (aghProcess) return;

    if (!fs.existsSync(AGH_PATH)) {
        console.log(`AdGuard binary not found at ${AGH_PATH} - skipping auto-start.`);
        return;
    }

    try {
        if (!isWin) {
            try { exec(`chmod +x "${AGH_PATH}"`); } catch(e) {}
        }

        // START ON PORT 3001
        const CONFIG_PATH = path.join(BIN_DIR, 'AdGuardHome.yaml');
        aghProcess = spawn(AGH_PATH, ['-s', 'run', '-w', BIN_DIR, '-c', CONFIG_PATH, '--no-check-update', '--no-etc-hosts'], {
            cwd: BIN_DIR,
            detached: true,
            stdio: 'ignore'
        });

        if (aghProcess) {
            aghProcess.unref();
            console.log("AdGuard Home (Real) started on port 3001.");
        }
    } catch (e) {
        console.error("Failed to start AdGuard Home:", e.message);
        aghProcess = null;
    }
}

function stopAdGuard() {
    const killCmd = isWin ? 'taskkill /F /IM AdGuardHome.exe' : 'pkill AdGuardHome_bin';
    exec(killCmd);
}

async function getAghStatus() {
    const portOpen = await isPortInUse(3001); 
    return {
        running: portOpen,
        binaryExists: fs.existsSync(AGH_PATH),
        platform: os.platform()
    };
}

module.exports = {
    startAdGuard,
    stopAdGuard,
    getAghStatus
};
