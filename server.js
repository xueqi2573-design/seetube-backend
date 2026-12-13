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

let client = null;
try {
    client = new TelegramClient(
        new StringSession(STRING_SESSION),
        API_ID,
        API_HASH,
        { connectionRetries: 3, timeout: 10000 }
    );
    client.connect().catch(err => console.log("Telegram connect failed:", err.message));
} catch (err) {
    console.log("Telegram client init failed:", err.message);
}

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
app.get('/api/stream/:id', (req, res) => {
    const video = videos.find(v => v.id === req.params.id);
    if (!video) return res.status(404).json({ error: "Video tidak ditemukan" });
    
    // Mock response untuk testing
    res.json({
        message: "Streaming endpoint - Telegram connection pending",
        video: video,
        note: "Fix STRING_SESSION to enable real streaming"
    });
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
