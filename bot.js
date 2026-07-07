/**
 * bot.js
 * ------
 * Telegram Live Stream Bot
 * Fetches channels from GitHub Gist, lets admin select via inline keyboard,
 * and uses FFmpeg to push the stream to Telegram's RTMP endpoint.
 */

require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const StreamManager = require('./stream-manager');
const { fetchChannels, getChannel, clearCache } = require('./channel-fetcher');

// ─── Config ────────────────────────────────────────────────────────────────────
const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = process.env.ADMIN_ID;
const GIST_ID = process.env.GIST_ID;

let RTMP_URL = process.env.RTMP_URL || 'rtmps://dc4-1.rtmp.t.me/s/';
let STREAM_KEY = process.env.STREAM_KEY || '';

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN is missing in .env');
  process.exit(1);
}
if (!ADMIN_ID) {
  console.error('❌ ADMIN_ID is missing in .env');
  process.exit(1);
}

// ─── Initialize Bot & Stream Manager ───────────────────────────────────────────
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

const streamer = new StreamManager({
  videoBitrate: process.env.VIDEO_BITRATE || '3000k',
  audioBitrate: process.env.AUDIO_BITRATE || '128k',
  preset: process.env.PRESET || 'veryfast',
  autoRestart: process.env.AUTO_RESTART !== 'false',
  maxRestarts: parseInt(process.env.MAX_RESTARTS) || 5,
});

console.log('🤖 Telegram Stream Bot started!');
console.log(`   Admin ID: ${ADMIN_ID}`);
console.log(`   Gist ID:  ${GIST_ID}`);

// ─── Middleware: Admin-only check ──────────────────────────────────────────────
function isAdmin(msg) {
  return String(msg.from.id) === String(ADMIN_ID);
}

function isAdminCallback(query) {
  return String(query.from.id) === String(ADMIN_ID);
}

// ─── Stream Manager Events → Notify Admin ──────────────────────────────────────
streamer.on('crashed', ({ code, signal, error }) => {
  bot.sendMessage(ADMIN_ID,
    `💥 *Stream crashed!*\n` +
    `Exit code: \`${code}\`, Signal: \`${signal}\`\n` +
    `Error: \`${error ? error.substring(0, 200) : 'Unknown'}\`\n` +
    `Auto-restart ${streamer.autoRestart ? 'enabled' : 'disabled'}...`,
    { parse_mode: 'Markdown' }
  ).catch(() => {});
});

streamer.on('restarted', (attempt) => {
  bot.sendMessage(ADMIN_ID,
    `🔄 *Stream auto-restarted* (attempt ${attempt}/${streamer.maxRestarts})`,
    { parse_mode: 'Markdown' }
  ).catch(() => {});
});

streamer.on('max_restarts_reached', () => {
  bot.sendMessage(ADMIN_ID,
    `❌ *Max restarts reached!*\nStream gave up after ${streamer.maxRestarts} attempts.\n` +
    `Use /stream to start manually.`,
    { parse_mode: 'Markdown' }
  ).catch(() => {});
});

streamer.on('restart_failed', (err) => {
  bot.sendMessage(ADMIN_ID,
    `❌ *Auto-restart failed:* ${err.message}`,
    { parse_mode: 'Markdown' }
  ).catch(() => {});
});

// ─── /start Command ────────────────────────────────────────────────────────────
bot.onText(/\/start/, (msg) => {
  if (!isAdmin(msg)) {
    bot.sendMessage(msg.chat.id, '🚫 Unauthorized.');
    return;
  }

  bot.sendMessage(msg.chat.id,
    `🎬 *Telegram Live Stream Bot*\n\n` +
    `Commands:\n` +
    `/stream — Channel list থেকে stream শুরু\n` +
    `/custom <url> — Custom URL stream\n` +
    `/stop — Stream বন্ধ\n` +
    `/status — Stream status দেখুন\n` +
    `/rtmp <url> <key> — RTMP URL + key set\n` +
    `/refresh — Channel list re-fetch\n` +
    `/help — এই help menu\n\n` +
    `⚡ FFmpeg: ${process.env.PRESET || 'veryfast'} | ${process.env.VIDEO_BITRATE || '3000k'} video`,
    { parse_mode: 'Markdown' }
  );
});

// ─── /help Command ─────────────────────────────────────────────────────────────
bot.onText(/\/help/, (msg) => {
  if (!isAdmin(msg)) return;
  bot.sendMessage(msg.chat.id,
    `📖 *How to use:*\n\n` +
    `*Step 1:* Telegram channel-এ যান → "Start Live Stream" → "Start with RTMP"\n` +
    `*Step 2:* RTMP URL আর Stream Key কপি করুন\n` +
    `*Step 3:* Bot-এ পাঠান: \`/rtmp <url> <key>\`\n` +
    `*Step 4:* \`/stream\` দিন → channel select করুন\n` +
    `*Step 5:* Done! Telegram channel-এ stream দেখা যাবে 🎉\n\n` +
    `*Tips:*\n` +
    `• Stream crash হলে auto-restart হবে (max ${streamer.maxRestarts} times)\n` +
    `• \`/custom <url>\` দিয়ে যেকোনো M3U8/RTSP URL stream করতে পারবেন\n` +
    `• RTMP key পরিবর্তন হলে \`/rtmp\` দিয়ে update করুন`,
    { parse_mode: 'Markdown' }
  );
});

// ─── /stream Command — Show Channel List ───────────────────────────────────────
bot.onText(/\/stream$/, async (msg) => {
  if (!isAdmin(msg)) return;

  if (!STREAM_KEY) {
    bot.sendMessage(msg.chat.id,
      `⚠️ *RTMP Stream Key সেট করা হয়নি!*\n\n` +
      `আগে RTMP credentials set করুন:\n` +
      `\`/rtmp <url> <key>\`\n\n` +
      `Telegram channel → Start Live Stream → Start with RTMP থেকে পাবেন।`,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  const statusMsg = await bot.sendMessage(msg.chat.id, '📡 Channel list loading...');

  try {
    const { channels } = await fetchChannels(GIST_ID);

    if (channels.length === 0) {
      bot.editMessageText('❌ কোনো active channel পাওয়া যায়নি।', {
        chat_id: msg.chat.id,
        message_id: statusMsg.message_id,
      });
      return;
    }

    // Build inline keyboard — each channel is a button
    const keyboard = channels.map(ch => {
      const qualityIcons = { '4K': '🔥', 'FHD': '📺', 'HD': '📺', 'SD': '📻' };
      const icon = qualityIcons[ch.quality] || '📺';
      const drmIcon = ch.keyValue ? ' 🔐' : '';
      const label = `${icon} ${ch.name} (${ch.quality})${drmIcon}`;
      const subtitle = ch.altName ? ` — ${ch.altName}` : '';
      return [{
        text: `${label}${subtitle}`,
        callback_data: `stream_${ch.id}`,
      }];
    });

    bot.editMessageText(
      `🎬 *Stream করতে channel select করুন:*\n\n` +
      `RTMP: \`${RTMP_URL}***\`\n` +
      `Channels: ${channels.length}টা active (🔐 = DRM Supported)`,
      {
        chat_id: msg.chat.id,
        message_id: statusMsg.message_id,
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: keyboard },
      }
    );
  } catch (err) {
    bot.editMessageText(`❌ Error: ${err.message}`, {
      chat_id: msg.chat.id,
      message_id: statusMsg.message_id,
    });
  }
});

// ─── Callback: Channel Selected → Start Stream ────────────────────────────────
bot.on('callback_query', async (query) => {
  if (!isAdminCallback(query)) {
    bot.answerCallbackQuery(query.id, { text: '🚫 Unauthorized' });
    return;
  }

  const data = query.data;

  if (data.startsWith('stream_')) {
    const channelId = parseInt(data.replace('stream_', ''));

    bot.answerCallbackQuery(query.id, { text: '🚀 Starting stream...' });

    // Update the message to show loading
    bot.editMessageText(`⏳ *Stream শুরু হচ্ছে...*\nFFmpeg initializing...`, {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'Markdown',
    });

    try {
      // Stop any existing stream first
      if (streamer.isRunning) {
        await streamer.stop();
      }

      const channel = await getChannel(GIST_ID, channelId);
      if (!channel) {
        bot.editMessageText(`❌ Channel ID ${channelId} পাওয়া যায়নি।`, {
          chat_id: query.message.chat.id,
          message_id: query.message.message_id,
        });
        return;
      }

      // FFmpeg is server-side — no CORS issues, always use direct URL (no proxy needed)
      let sourceUrl = channel.streamUrl;

      await streamer.start(sourceUrl, RTMP_URL, STREAM_KEY, channel.keyValue);

      bot.editMessageText(
        `✅ *Stream Live!*\n\n` +
        `📺 Channel: *${channel.name}*\n` +
        `📡 Quality: ${channel.quality}\n` +
        `🔗 Source: \`${channel.streamUrl.substring(0, 50)}...\`\n\n` +
        `Use /stop to end the stream.\n` +
        `Use /status to check health.`,
        {
          chat_id: query.message.chat.id,
          message_id: query.message.message_id,
          parse_mode: 'Markdown',
        }
      );
    } catch (err) {
      bot.editMessageText(
        `❌ *Stream start failed!*\n\n\`${err.message}\`\n\nMake sure FFmpeg is installed.`,
        {
          chat_id: query.message.chat.id,
          message_id: query.message.message_id,
          parse_mode: 'Markdown',
        }
      );
    }
  }

  if (data === 'confirm_stop') {
    bot.answerCallbackQuery(query.id, { text: '⏹️ Stopping...' });
    await streamer.stop();
    bot.editMessageText('⏹️ *Stream stopped.*', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      parse_mode: 'Markdown',
    });
  }

  if (data === 'cancel_stop') {
    bot.answerCallbackQuery(query.id, { text: '✅ Cancelled' });
    bot.editMessageText('✅ Stream still running.', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
    });
  }
});

// ─── /custom <url> — Stream any URL ────────────────────────────────────────────
bot.onText(/\/custom (.+)/, async (msg, match) => {
  if (!isAdmin(msg)) return;

  const sourceUrl = match[1].trim();

  if (!STREAM_KEY) {
    bot.sendMessage(msg.chat.id,
      `⚠️ RTMP key সেট করা হয়নি। আগে \`/rtmp <url> <key>\` দিন।`,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  const statusMsg = await bot.sendMessage(msg.chat.id, '⏳ Custom stream শুরু হচ্ছে...');

  try {
    if (streamer.isRunning) {
      await streamer.stop();
    }

    await streamer.start(sourceUrl, RTMP_URL, STREAM_KEY, channel.keyValue);

    bot.editMessageText(
      `✅ *Custom Stream Live!*\n\n` +
      `🔗 Source: \`${sourceUrl.substring(0, 60)}...\`\n\n` +
      `Use /stop to end.`,
      {
        chat_id: msg.chat.id,
        message_id: statusMsg.message_id,
        parse_mode: 'Markdown',
      }
    );
  } catch (err) {
    bot.editMessageText(`❌ Failed: \`${err.message}\``, {
      chat_id: msg.chat.id,
      message_id: statusMsg.message_id,
      parse_mode: 'Markdown',
    });
  }
});

// ─── /stop Command ─────────────────────────────────────────────────────────────
bot.onText(/\/stop/, async (msg) => {
  if (!isAdmin(msg)) return;

  if (!streamer.isRunning) {
    bot.sendMessage(msg.chat.id, '⚠️ কোনো stream চলছে না।');
    return;
  }

  // Confirm before stopping
  const status = streamer.getStatus();
  bot.sendMessage(msg.chat.id,
    `⚠️ *Stream চলছে* (${status.uptime})\n\nবন্ধ করতে চান?`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '⏹️ হ্যাঁ, বন্ধ করো', callback_data: 'confirm_stop' },
            { text: '❌ না', callback_data: 'cancel_stop' },
          ],
        ],
      },
    }
  );
});

// ─── /status Command ───────────────────────────────────────────────────────────
bot.onText(/\/status/, (msg) => {
  if (!isAdmin(msg)) return;

  const status = streamer.getStatus();

  if (!status.running) {
    bot.sendMessage(msg.chat.id,
      `📊 *Stream Status: Offline*\n\n` +
      `Use /stream to start a new stream.`,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  bot.sendMessage(msg.chat.id,
    `📊 *Stream Status: 🟢 Live*\n\n` +
    `📺 Source: \`${status.source ? status.source.substring(0, 60) + '...' : 'N/A'}\`\n` +
    `⏱️ Uptime: *${status.uptime}*\n` +
    `🔄 Restarts: ${status.restartCount}\n` +
    `📡 RTMP: \`${RTMP_URL}***\`\n\n` +
    `_Last FFmpeg output:_\n\`${status.lastLog ? status.lastLog.substring(0, 200) : 'No output yet'}\``,
    { parse_mode: 'Markdown' }
  );
});

// ─── /rtmp <url> <key> — Set RTMP credentials ─────────────────────────────────
bot.onText(/\/rtmp (.+)/, (msg, match) => {
  if (!isAdmin(msg)) return;

  const parts = match[1].trim().split(/\s+/);

  if (parts.length < 2) {
    bot.sendMessage(msg.chat.id,
      `⚠️ Format: \`/rtmp <RTMP_URL> <STREAM_KEY>\`\n\n` +
      `Example:\n\`/rtmp rtmps://dc4-1.rtmp.t.me/s/ your_stream_key_here\``,
      { parse_mode: 'Markdown' }
    );
    return;
  }

  RTMP_URL = parts[0];
  STREAM_KEY = parts.slice(1).join(' ');

  bot.sendMessage(msg.chat.id,
    `✅ *RTMP credentials updated!*\n\n` +
    `URL: \`${RTMP_URL}\`\n` +
    `Key: \`${STREAM_KEY.substring(0, 8)}...\`\n\n` +
    `Now use /stream to start streaming.`,
    { parse_mode: 'Markdown' }
  );
});

// ─── /refresh Command — Re-fetch channel list ─────────────────────────────────
bot.onText(/\/refresh/, async (msg) => {
  if (!isAdmin(msg)) return;

  clearCache();
  const statusMsg = await bot.sendMessage(msg.chat.id, '🔄 Channel list refreshing...');

  try {
    const { channels } = await fetchChannels(GIST_ID, true);
    bot.editMessageText(
      `✅ *Refreshed!* ${channels.length}টা active channel পাওয়া গেছে।`,
      {
        chat_id: msg.chat.id,
        message_id: statusMsg.message_id,
        parse_mode: 'Markdown',
      }
    );
  } catch (err) {
    bot.editMessageText(`❌ Refresh failed: ${err.message}`, {
      chat_id: msg.chat.id,
      message_id: statusMsg.message_id,
    });
  }
});

// ─── Graceful Shutdown ─────────────────────────────────────────────────────────
async function shutdown(signal) {
  console.log(`\n🛑 ${signal} received. Shutting down...`);

  if (streamer.isRunning) {
    console.log('⏹️  Stopping active stream...');
    await streamer.stop();
  }

  bot.stopPolling();
  console.log('👋 Bot stopped. Goodbye!');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ─── Error Handling ────────────────────────────────────────────────────────────
bot.on('polling_error', (err) => {
  console.error('🔴 Polling error:', err.code || err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('⚠️  Unhandled rejection:', reason);
});
