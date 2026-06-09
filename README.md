# Private Media Hub

Private Media Hub is a self-hosted media streaming server for your home Wi-Fi or LAN. It lets you upload video files, add posters and metadata, stream to phones, laptops, tablets, and TVs, and manage access from an admin dashboard.

Developed by [JOJIN JOHN](https://www.linkedin.com/in/jojin-john/).

Documentation website: [https://jojin1709.github.io/private-media-hub/](https://jojin1709.github.io/private-media-hub/)

![Private Media Hub preview](docs/assets/hero-preview.png)

## Features

- Stream local video files from a Node.js and Express server
- Admin dashboard for uploads, posters, subtitles, categories, and metadata
- Public profile flow with continue-watching support in the browser
- Access logs, audit logs, and IP blocking tools
- SQLite database created automatically on first run
- Optional external metadata API support

## Requirements

- Node.js 18 or newer
- npm
- A Windows, macOS, or Linux computer on the same network as the devices you want to stream to

## Download

Use one of these options:

```bash
git clone https://github.com/jojin1709/private-media-hub.git
cd private-media-hub
```

Or click **Code** > **Download ZIP** on GitHub, unzip it, and open a terminal in the project folder.

You can also download the latest main branch directly:

```text
https://github.com/jojin1709/private-media-hub/archive/refs/heads/main.zip
```

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create your local environment file:

```bash
copy .env.example .env
```

On macOS or Linux:

```bash
cp .env.example .env
```

3. Open `.env` and change these values:

```env
SESSION_SECRET=use-a-long-random-secret
ADMIN_USERNAME=admin
ADMIN_PASSWORD=choose-a-strong-password
```

4. Start the server:

```bash
npm start
```

5. Open the app:

```text
http://localhost:3000
```

Admin login:

```text
http://localhost:3000/login
```

Use the `ADMIN_USERNAME` and `ADMIN_PASSWORD` you set in `.env`. The first admin account is created when the database is created for the first time.

## Use On Other Devices

Keep every device on the same Wi-Fi network. Find the IP address of the computer running the server, then open this on your phone, tablet, laptop, or TV browser:

```text
http://YOUR-PC-IP:3000
```

Example:

```text
http://192.168.1.25:3000
```

## Upload Movies

1. Go to `/login`.
2. Sign in as admin.
3. Open the file manager.
4. Upload video files.
5. Add title, category, poster, and subtitle data if needed.

The app stores uploads, posters, subtitles, generated logs, and the SQLite database locally. These files are intentionally not included in GitHub.

## Optional API Keys

The app can use external APIs for movie metadata. These are optional. Add keys to `.env` only if you need those features:

```env
TMDB_API_KEY=
MDBLIST_API_KEY=
OTT_RAPIDAPI_KEY=
```

## Production With PM2

Install PM2:

```bash
npm install -g pm2
```

Start the app:

```bash
npm run start:prod
```

View logs:

```bash
pm2 logs private-media-hub
```

Stop the app:

```bash
pm2 stop private-media-hub
```

## Troubleshooting

- If `npm install` fails on SQLite, install the latest Node.js LTS version and try again.
- If another app already uses port `3000`, change `PORT` in `.env`.
- If other devices cannot connect, allow Node.js through your firewall and make sure they are on the same Wi-Fi network.
- If you changed `ADMIN_USERNAME` or `ADMIN_PASSWORD` after the first run, delete `database.sqlite` and restart to create a fresh database.

## Developer

Developed by **JOJIN JOHN**.

LinkedIn: [https://www.linkedin.com/in/jojin-john/](https://www.linkedin.com/in/jojin-john/)
