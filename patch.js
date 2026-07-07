const fs = require('fs');
let content = fs.readFileSync('bot.js', 'utf8');

// Replace the filter logic with just mapping all channels
const startMarker = '// Filter channels — only show HLS/M3U8 that FFmpeg can actually play';
const endMarker = 'reply_markup: { inline_keyboard: keyboard },\n      }\n    );';

const startIndex = content.indexOf(startMarker);
const endIndex = content.indexOf(endMarker) + endMarker.length;

if (startIndex !== -1 && endIndex !== -1) {
  const replacement = `// Build inline keyboard — each channel is a button
    const keyboard = channels.map(ch => {
      const qualityIcons = { '4K': '🔥', 'FHD': '📺', 'HD': '📺', 'SD': '📻' };
      const icon = qualityIcons[ch.quality] || '📺';
      const drmIcon = ch.keyValue ? ' 🔐' : '';
      const label = \`\${icon} \${ch.name} (\${ch.quality})\${drmIcon}\`;
      const subtitle = ch.altName ? \` — \${ch.altName}\` : '';
      return [{
        text: \`\${label}\${subtitle}\`,
        callback_data: \`stream_\${ch.id}\`,
      }];
    });

    bot.editMessageText(
      \`🎬 *Stream করতে channel select করুন:*\\n\\n\` +
      \`RTMP: \\\`\${RTMP_URL}***\\\`\\n\` +
      \`Channels: \${channels.length}টা active (🔐 = DRM Supported)\`,
      {
        chat_id: msg.chat.id,
        message_id: statusMsg.message_id,
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: keyboard },
      }
    );`;

  content = content.substring(0, startIndex) + replacement + content.substring(endIndex);
}

content = content.replace(
  'await streamer.start(sourceUrl, RTMP_URL, STREAM_KEY);',
  'await streamer.start(sourceUrl, RTMP_URL, STREAM_KEY, channel.keyValue);'
);

fs.writeFileSync('bot.js', content);
console.log('Patch applied successfully!');
