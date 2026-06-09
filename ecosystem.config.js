module.exports = {
  apps: [{
    name: "private-media-hub",
    script: "./server.js",
    instances: 1, // Change to "max" or an integer if you want clustering, but sqlite might lock, so stick to 1
    exec_mode: "fork",
    env: {
      NODE_ENV: "development",
    },
    env_production: {
      NODE_ENV: "production",
      PORT: 3000
    },
    log_date_format: "YYYY-MM-DD HH:mm Z",
    error_file: "./logs/error.log",
    out_file: "./logs/out.log",
    merge_logs: true,
    watch: false, // Don't watch in production to avoid restarts on every upload
    max_memory_restart: "1G",
  }]
};
