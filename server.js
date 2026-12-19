const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Simple in-memory rate limiter (3 requests per minute per IP)
const rateLimitMap = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const timestamps = (rateLimitMap.get(ip) || []).filter(t => now - t < 60000);
  if (timestamps.length >= 3) return true;
  timestamps.push(now);
  rateLimitMap.set(ip, timestamps);
  return false;
}

// Cleanup rate limit map every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, timestamps] of rateLimitMap.entries()) {
    const valid = timestamps.filter(t => now - t < 60000);
    if (valid.length === 0) rateLimitMap.delete(ip);
    else rateLimitMap.set(ip, valid);
  }
}, 5 * 60 * 1000);

app.post('/api/download', (req, res) => {
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please wait a minute.' });
  }

  const { url, format } = req.body;
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'Please enter a valid video URL.' });
  }

  const isAudio = format === 'mp3';
  const ext = isAudio ? 'mp3' : 'mp4';
  const tmpFile = path.join('/tmp', `dl_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);

  const args = isAudio
    ? ['-f', 'bestaudio', '-x', '--audio-format', 'mp3', '--no-playlist', '-o', tmpFile, url]
    : ['-f', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best', '--merge-output-format', 'mp4', '--no-playlist', '-o', tmpFile, url];

  const ytdlp = spawn('yt-dlp', args);
  let errorOutput = '';

  ytdlp.stderr.on('data', (data) => {
    errorOutput += data.toString();
  });

  ytdlp.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(tmpFile)) {
      console.error('yt-dlp error:', errorOutput);
      return res.status(500).json({ error: 'Could not download this video. Make sure it is public and supported.' });
    }

    res.setHeader('Content-Disposition', `attachment; filename="video_${Date.now()}.${ext}"`);
    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');

    const stream = fs.createReadStream(tmpFile);
    stream.pipe(res);

    // Delete temporary file immediately after sending
    const cleanup = () => {
      if (fs.existsSync(tmpFile)) fs.unlink(tmpFile, () => {});
    };
    res.on('finish', cleanup);
    res.on('close', cleanup);
  });
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});