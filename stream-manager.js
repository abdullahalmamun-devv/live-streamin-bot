/**
 * stream-manager.js
 * -----------------
 * Manages FFmpeg process lifecycle for pushing streams to Telegram RTMP.
 * Handles start, stop, auto-restart on crash, and status reporting.
 */

const { spawn } = require('child_process');
const { EventEmitter } = require('events');

class StreamManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.ffmpegProcess = null;
    this.isRunning = false;
    this.isStopping = false; // Flag to distinguish manual stop from crash
    this.startTime = null;
    this.currentSource = null;
    this.currentRtmpUrl = null;
    this.currentStreamKey = null;
    this.lastLog = '';

    // FFmpeg settings
    this.videoBitrate = options.videoBitrate || '3000k';
    this.audioBitrate = options.audioBitrate || '128k';
    this.preset = options.preset || 'veryfast';

    // Auto-restart settings
    this.autoRestart = options.autoRestart !== false;
    this.maxRestarts = options.maxRestarts || 5;
    this.restartCount = 0;
    this.restartTimer = null;
  }

  /**
   * Build the FFmpeg command arguments
   */
  _buildArgs(sourceUrl, rtmpUrl, streamKey, keyValue) {
    const destination = `${rtmpUrl}${streamKey}`;

    // Build dynamic headers based on source domain
    const isToffee = sourceUrl.includes('toffeelive.com');

    const args = [
      // HTTP headers (must come BEFORE -i to apply to input)
      '-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      // Only send Referer for domains that need it (Toffee CDN checks referer)
      ...(isToffee ? ['-headers', 'Referer: https://toffeelive.com/\r\nOrigin: https://toffeelive.com\r\n'] : []),

      // Add CENC decryption key for DRM channels
      ...(keyValue ? ['-cenc_decryption_key', keyValue] : []),

      // Error resilience for input (must come BEFORE -i)
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_at_eof', '1',
      '-reconnect_on_network_error', '1',
      '-reconnect_on_http_error', '4xx,5xx',
      '-reconnect_delay_max', '5',
      '-rw_timeout', '15000000',

      // Input
      '-re',                          // Read input at native frame rate (essential for live)
      '-i', sourceUrl,                // Source stream URL

      // Video encoding (Direct stream copy for 100% Original Quality & 0% CPU usage)
      '-c:v', 'copy',

      // Audio encoding (Re-encode to AAC for strict RTMP compatibility)
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '44100',
      '-ac', '2',                    // Stereo

      // Output settings
      '-f', 'flv',                   // RTMP requires FLV container
      '-flvflags', 'no_duration_filesize',

      destination,
    ];

    return args;
  }

  /**
   * Start streaming from source to Telegram RTMP
   */
  start(sourceUrl, rtmpUrl, streamKey, keyValue) {
    return new Promise((resolve, reject) => {
      if (this.isRunning) {
        reject(new Error('Stream is already running. Use /stop first.'));
        return;
      }

      this.currentSource = sourceUrl;
      this.currentRtmpUrl = rtmpUrl;
      this.currentStreamKey = streamKey;
      this.currentKeyValue = keyValue;
      this.isStopping = false;

      const args = this._buildArgs(sourceUrl, rtmpUrl, streamKey, keyValue);

      console.log('🚀 Starting FFmpeg...');
      console.log(`   Source: ${sourceUrl}`);
      console.log(`   RTMP:   ${rtmpUrl}***`);

      try {
        this.ffmpegProcess = spawn('ffmpeg', args, {
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(new Error(`Failed to spawn FFmpeg: ${err.message}. Is FFmpeg installed?`));
        return;
      }

      this.isRunning = true;
      this.startTime = Date.now();

      // Collect stderr for logging (FFmpeg outputs to stderr)
      this.ffmpegProcess.stderr.on('data', (data) => {
        const line = data.toString().trim();
        if (line) {
          this.lastLog = line;
          // Only log important lines to avoid flooding
          if (line.includes('frame=') || line.includes('Error') || line.includes('error')) {
            // Emit progress for frame lines
            if (line.includes('frame=')) {
              this.emit('progress', line);
            }
          }
          if (line.includes('Error') || line.includes('error') || line.includes('failed') || line.includes('403') || line.includes('404')) {
            this.lastError = line;
            console.error('⚠️  FFmpeg:', line);
          }
        }
      });

      this.ffmpegProcess.stdout.on('data', (data) => {
        // FFmpeg rarely outputs to stdout, but capture it
        const line = data.toString().trim();
        if (line) console.log('FFmpeg stdout:', line);
      });

      // Handle process exit
      this.ffmpegProcess.on('close', (code, signal) => {
        const wasRunning = this.isRunning;
        this.isRunning = false;
        this.ffmpegProcess = null;

        if (this.isStopping) {
          // Manual stop — don't restart
          console.log('⏹️  Stream stopped manually.');
          this.restartCount = 0;
          this.emit('stopped');
          return;
        }

        if (wasRunning) {
          console.error(`💥 FFmpeg exited unexpectedly. Code: ${code}, Signal: ${signal}`);
          this.emit('crashed', { code, signal, error: this.lastError || 'Unknown error' });

          // Auto-restart logic
          if (this.autoRestart && this.restartCount < this.maxRestarts) {
            this.restartCount++;
            const delay = Math.min(5000 * this.restartCount, 30000); // Backoff: 5s, 10s, 15s...
            console.log(`🔄 Auto-restarting in ${delay / 1000}s... (attempt ${this.restartCount}/${this.maxRestarts})`);

            this.restartTimer = setTimeout(() => {
              this.start(this.currentSource, this.currentRtmpUrl, this.currentStreamKey)
                .then(() => this.emit('restarted', this.restartCount))
                .catch(err => {
                  console.error('❌ Auto-restart failed:', err.message);
                  this.emit('restart_failed', err);
                });
            }, delay);
          } else if (this.restartCount >= this.maxRestarts) {
            console.error(`❌ Max restarts (${this.maxRestarts}) reached. Giving up.`);
            this.restartCount = 0;
            this.emit('max_restarts_reached');
          }
        }
      });

      // Handle spawn errors
      this.ffmpegProcess.on('error', (err) => {
        this.isRunning = false;
        this.ffmpegProcess = null;
        console.error('❌ FFmpeg spawn error:', err.message);
        reject(new Error(`FFmpeg error: ${err.message}. Make sure FFmpeg is installed and in PATH.`));
      });

      // Consider stream started after a short delay (FFmpeg takes a moment to initialize)
      setTimeout(() => {
        if (this.isRunning) {
          console.log('✅ Stream is live!');
          this.restartCount = 0; // Reset on successful start
          resolve();
        }
      }, 3000);
    });
  }

  /**
   * Stop the current stream
   */
  stop() {
    return new Promise((resolve) => {
      if (this.restartTimer) {
        clearTimeout(this.restartTimer);
        this.restartTimer = null;
      }

      if (!this.isRunning || !this.ffmpegProcess) {
        this.isRunning = false;
        resolve();
        return;
      }

      this.isStopping = true;

      // Graceful shutdown: send 'q' to FFmpeg stdin
      try {
        this.ffmpegProcess.stdin.write('q');
      } catch {
        // stdin might be closed already
      }

      // Force kill after 5 seconds if graceful shutdown fails
      const forceKillTimer = setTimeout(() => {
        if (this.ffmpegProcess) {
          console.log('⚡ Force killing FFmpeg...');
          this.ffmpegProcess.kill('SIGKILL');
        }
      }, 5000);

      this.ffmpegProcess.on('close', () => {
        clearTimeout(forceKillTimer);
        this.isRunning = false;
        this.ffmpegProcess = null;
        resolve();
      });
    });
  }

  /**
   * Get current stream status
   */
  getStatus() {
    if (!this.isRunning) {
      return {
        running: false,
        source: null,
        uptime: null,
        lastLog: this.lastLog,
      };
    }

    const uptimeMs = Date.now() - this.startTime;
    const hours = Math.floor(uptimeMs / 3600000);
    const minutes = Math.floor((uptimeMs % 3600000) / 60000);
    const seconds = Math.floor((uptimeMs % 60000) / 1000);

    return {
      running: true,
      source: this.currentSource,
      uptime: `${hours}h ${minutes}m ${seconds}s`,
      uptimeMs,
      lastLog: this.lastLog,
      restartCount: this.restartCount,
    };
  }
}

module.exports = StreamManager;
