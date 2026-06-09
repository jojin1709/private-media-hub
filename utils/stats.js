const os = require('os');
const fs = require('fs');

function getCPUUsage() {
    const cpus = os.cpus();
    let user = 0, nice = 0, sys = 0, idle = 0, irq = 0;
    for (let cpu of cpus) {
        user += cpu.times.user;
        nice += cpu.times.nice;
        sys += cpu.times.sys;
        idle += cpu.times.idle;
        irq += cpu.times.irq;
    }
    const total = user + nice + sys + idle + irq;
    return {
        idle: idle,
        total: total
    };
}

let startMeasure = getCPUUsage();

function getServerStats() {
    const endMeasure = getCPUUsage();
    const idleDiff = endMeasure.idle - startMeasure.idle;
    const totalDiff = endMeasure.total - startMeasure.total;
    const cpuPercentage = totalDiff > 0 ? (100 - Math.floor(100 * idleDiff / totalDiff)) : 0;
    startMeasure = endMeasure;

    const freeMem = os.freemem();
    const totalMem = os.totalmem();
    const ramPercentage = Math.floor(100 * (totalMem - freeMem) / totalMem);

    let temp = 'N/A';
    try {
        // Linux Thermal Path
        if (fs.existsSync('/sys/class/thermal/thermal_zone0/temp')) {
            const rawTemp = fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8');
            temp = (parseInt(rawTemp) / 1000).toFixed(1) + '°C';
        }
    } catch (e) {}

    return {
        cpu: cpuPercentage + '%',
        ram: ramPercentage + '%',
        temp: temp,
        uptime: Math.floor(os.uptime() / 3600) + 'h ' + Math.floor((os.uptime() % 3600) / 60) + 'm',
        platform: os.platform(),
        disk: getDiskSpace()
    };
}

function getDiskSpace() {
    try {
        const stats = fs.statfsSync(process.cwd());
        const total = stats.bsize * stats.blocks;
        const free = stats.bsize * stats.bfree;
        const used = total - free;
        const percent = Math.round((used / total) * 100);
        
        const format = (bytes) => (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
        
        return {
            free: format(free),
            used: format(used),
            total: format(total),
            percent: percent
        };
    } catch (e) {
        return { free: '0 GB', used: '0 GB', total: '0 GB', percent: 0 };
    }
}

module.exports = { getServerStats };
