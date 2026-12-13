// server.js - SeeTube Backend API
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// === KONFIGURASI TELEGRAM ===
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

// === DATABASE VIDEO (Hardcoded untuk sekarang) ===
let videos = [
    {
        id: "1",
        title: "Tutorial React JS untuk Pemula",
        channel: "SeeTube Dev",
        thumbnail: "https://picsum.photos/seed/seetube1/640/360",
        messageId: 105,
        duration: 600,
        views: 1250
    },
    {
        id: "2",
        title: "Cara Deploy Web ke GitHub Pages",
        channel: "SeeTube Tech",
        thumbnail: "https://picsum.photos/seed/seetube2/640/360",
        messageId: 106,
        duration: 300,
        views: 890
    }
];

// === ROUTE: HOME ===
app.get('/', (req, res) => {
    res.json({
        name: "SeeTube API",
        version: "1.0.0",
        status: "running",
        platform: "Railway",
        endpoints: ["/api/videos", "/api/stream/:id"]
    });
});

// === ROUTE: DAFTAR VIDEO ===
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

// === ROUTE: STREAMING VIDEO ===
app.get('/api/stream/:id', async (req, res) => {
    const video = videos.find(v => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: "Video tidak ditemukan" });

    try {
        console.log(`[SeeTube] Streaming: ${video.title}`);
        
        video.views = (video.views || 0) + 1;
        
        const message = await client.getMessages(CHAT_ID, { ids: [video.messageId] });
        if (!message[0]) return res.status(404).json({ error: "File tidak ada di Telegram" });

        const msg = message[0];
        const document = msg.document || msg.video;
        if (!document) return res.status(400).json({ error: "Bukan file video" });

        const fileSize = document.size;
        const mimeType = document.mimeType || 'video/mp4';
        
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        
        const range = req.headers.range;
        let offset = 0;
        let limit = fileSize;

        if (range) {
            const parts = range.replace(/bytes=/, "").split("-");
            offset = parseInt(parts[0], 10);
            limit = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
            
            res.status(206);
            res.setHeader('Content-Range', `bytes ${offset}-${limit}/${fileSize}`);
            res.setHeader('Content-Length', limit - offset + 1);
        } else {
            res.setHeader('Content-Length', fileSize);
        }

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
        res.status(500).json({ error: "Gagal streaming video" });
    }
});

// === HEALTH CHECK ===
app.get('/health', (req, res) => {
    res.json({ status: "OK", uptime: process.uptime() });
});

// === START SERVER ===
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
    console.log(`🎬 SeeTube API running on port ${PORT}`);
    
    try {
        await client.connect();
        console.log("✅ Connected to Telegram");
    } catch (error) {
        console.error("❌ Failed to connect to Telegram:", error);
    }
});