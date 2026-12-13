// server.js - SeeTube Backend API (Final Streaming Version)
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const app = express();
app.use(cors());
app.use(express.json());

const API_ID = parseInt(process.env.TG_API_ID);
const API_HASH = process.env.TG_API_HASH;
const STRING_SESSION = process.env.TG_STRING_SESSION;
const CHAT_ID = parseInt(process.env.TG_CHAT_ID);

const client = new TelegramClient(
    new StringSession(STRING_SESSION),
    API_ID,
    API_HASH,
    { connectionRetries: 5 }
);

let isConnected = false;
async function ensureConnected() {
    if (isConnected) return true;
    try {
        await client.connect();
        isConnected = true;
        console.log("✅ Connected to Telegram");
        return true;
    } catch (err) {
        console.error("❌ Telegram connect failed:", err.message);
        return false;
    }
}

// === DATABASE VIDEO ===
let videos = [
    {
        id: "1",
        title: "Video Pertama Saya di SeeTube",
        channel: "SeeTube Cloud",
        thumbnail: "https://picsum.photos/seed/seetube1/640/360",
        messageId: 12,        // ← NANTI GANTI dengan messageId ASLI
        duration: 600,
        views: 0
    }
];

app.get('/', (req, res) => {
    res.json({
        name: "SeeTube API",
        version: "2.0.0",
        status: "running",
        platform: "Railway",
        endpoints: ["/api/videos", "/api/stream/:id"]
    });
});

app.get('/api/videos', (req, res) => {
    const response = videos.map(v => ({
        id: v.id,
        title: v.title,
        channel: v.channel,
        thumbnail: v.thumbnail,
        duration: v.duration,
        views: v.views,
        streamUrl: `/api/stream/${v.id}`
    }));
    res.json(response);
});

app.get('/api/stream/:id', async (req, res) => {
    const video = videos.find(v => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: "Video tidak ditemukan" });

    const connected = await ensureConnected();
    if (!connected) return res.status(503).json({ error: "Telegram tidak bisa connect. Cek STRING_SESSION." });

    try {
        console.log(`[SeeTube] Streaming: ${video.title} (msgId: ${video.messageId})`);
        video.views = (video.views || 0) + 1;

        const messages = await client.getMessages(CHAT_ID, { ids: [video.messageId] });
        if (!messages[0]) return res.status(404).json({ error: "Pesan tidak ada di channel. Cek messageId & TG_CHAT_ID." });

        const msg = messages[0];
        const media = msg.document || msg.video;
        if (!media) return res.status(400).json({ error: "Pesan bukan file video. Upload MP4 ke channel." });

        const fileSize = media.size;
        const mimeType = media.mimeType || 'video/mp4';

        res.setHeader('Content-Type', mimeType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');

        const range = req.headers.range;
        let offset = 0;
        let limit = fileSize - 1;

        if (range) {
            const parts = range.replace(/bytes=/, "").split("-");
            offset = parseInt(parts[0], 10);
            limit = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
            res.status(206);
            res.setHeader('Content-Range', `bytes ${offset}-${limit}/${fileSize}`);
        }
        res.setHeader('Content-Length', limit - offset + 1);

        const buffer = await client.downloadMedia(msg, {
            offset: offset,
            limit: limit - offset + 1
        });

        if (Buffer.isBuffer(buffer)) {
            res.send(buffer);
        } else {
            res.status(500).json({ error: "Gagal download dari Telegram" });
        }
    } catch (error) {
        console.error("[SeeTube Error]", error);
        res.status(500).json({ error: "Gagal streaming: " + error.message });
    }
});

app.get('/health', (req, res) => {
    res.json({ status: "OK", telegramConnected: isConnected, uptime: process.uptime() });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🎬 SeeTube API running on port ${PORT}`);
});
