# 📺 Telegram Live Stream Bot

A powerful Node.js based Telegram Bot that fetches live IPTV channels (HLS/M3U8) from a remote Gist database and streams them directly to a Telegram Channel via RTMP using FFmpeg.

## ✨ Features

- **Inline Channel Selection:** Type `/stream` in your bot to get an inline keyboard of all available channels (sorted by quality like 4K, FHD).
- **100% Original Quality (Lossless):** Uses `Stream Copy` (`-c:v copy`) to push the video exactly as it comes from the source without re-encoding, ensuring the best quality and **0% CPU Usage** on your VPS.
- **DRM Decryption Support:** Can seamlessly decrypt CENC/DRM-protected channels (indicated by 🔐) on-the-fly and push them to Telegram.
- **Robust Auto-Reconnect:** Advanced FFmpeg HTTP/HLS flags ensure that temporary network lags or HLS playlist drops are recovered automatically without the stream buffering permanently.
- **Crash Recovery:** If FFmpeg ever crashes, the bot automatically restarts the stream within 5 seconds to keep the live broadcast running.
- **Admin Only:** Only authorized Telegram users (set via Admin ID) can control the bot.

---

## ⚙️ Prerequisites

Before you begin, ensure you have met the following requirements:
1. **Node.js:** v18.x or newer installed.
2. **FFmpeg:** v7.x or newer installed on your system (must be added to system PATH).

---

## 🚀 Installation

1. Clone or download this project to your VPS/Local PC.
2. Navigate to the project directory:
   ```bash
   cd telegram-stream-bot
   ```
3. Install the dependencies:
   ```bash
   npm install
   ```

---

## 🛠️ Configuration

Create a `.env` file in the root directory (or edit the existing one) with the following details:

```env
# Bot Configuration
TELEGRAM_BOT_TOKEN=your_bot_token_here
ADMIN_ID=your_telegram_id_here
NEXT_PUBLIC_PUBLIC_GIST_ID=your_gist_id_here

# Telegram RTMP Details (Get this from your Telegram Channel -> Start Live Stream)
RTMP_URL=rtmps://dc5-1.rtmp.t.me/s/
STREAM_KEY=your_stream_key_here
```

> **Note on RTMP Key:** 
> Telegram's RTMP keys expire if a stream is closed or crashes multiple times. If you get an FFmpeg exit code `-138` (I/O Error), simply go to your Telegram channel, Stop the current stream, start a new one, and copy the new RTMP URL & Stream Key into this `.env` file.

---

## 🏃‍♂️ Running the Bot

Start the bot by running:

```bash
node bot.js
```

You should see an output similar to:
```
🤖 Telegram Stream Bot started!
   Admin ID: 123456789
   Gist ID:  ...
```

---

## 📱 Telegram Commands

Send these commands directly to your bot on Telegram:

- `/start` - Check if the bot is alive.
- `/stream` - Fetches the channel list from your Gist and displays them as clickable buttons. Click any channel to start broadcasting it to your Telegram Channel.
- `/stop` - Manually kills the FFmpeg process and stops the current live stream.
- `/status` - Checks whether a stream is currently running, how long it has been running, and its auto-restart state.

---

## 🧠 How it Works

1. **Channel Fetcher:** The bot reads the encrypted JSON data from your public Gist, decrypts it, and extracts the `.m3u8` URLs and DRM Keys (if any).
2. **Stream Manager:** When a channel is selected, `stream-manager.js` spawns an FFmpeg child process.
3. **FFmpeg Magic:** 
   - It fakes a Web Browser (`User-Agent` and `Referer` headers) to bypass Cloudflare/CDN blocks.
   - It reads the source `.m3u8` stream continuously.
   - It passes the `-cenc_decryption_key` if the channel is DRM protected.
   - It copies the video stream (`-c:v copy`) and wraps it in an `.flv` container to push to Telegram's `rtmps://` endpoint.

---

## 📝 License
This project is open-source and free to use for personal streaming setups.
