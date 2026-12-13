require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bigInt = require('big-integer');
const { TelegramClient } = require('telegram');
const { StringSession } = require('telegram/sessions');

const app = express();
app.use(cors());

const rawApiId = (process.env.API_ID || process.env.TG_API_ID || '').trim();
const apiHash = (process.env.API_HASH || process.env.TG_API_HASH || '').trim();
const rawSession = (process.env.STRING_SESSION || process.env.TG_STRING_SESSION || '').trim();
const rawChannelId = (process.env.CHANNEL_ID || process.env.TG_CHAT_ID || '').trim();

if (!rawApiId || !apiHash || !rawChannelId) {
    console.error('Variabel API_ID/TG_API_ID, API_HASH/TG_API_HASH, atau CHANNEL_ID/TG_CHAT_ID belum lengkap.');
    process.exit(1);
}

const apiId = Number(rawApiId);
if (!Number.isInteger(apiId) || apiId <= 0) {
    console.error('Nilai API_ID/TG_API_ID tidak valid:', rawApiId);
    process.exit(1);
}

let channelId;
try {
    channelId = BigInt(rawChannelId);
} catch (err) {
    console.error('Nilai CHANNEL_ID/TG_CHAT_ID tidak valid untuk BigInt:', rawChannelId);
    process.exit(1);
}

const stringSession = new StringSession(rawSession);
const client = new TelegramClient(stringSession, apiId, apiHash, {
    connectionRetries: 5,
});

async function ensureConnected() {
    if (!rawSession) {
        throw new Error('STRING_SESSION / TG_STRING_SESSION kosong di environment.');
    }
    if (!client.connected) {
        await client.connect();
    }
}

app.get('/api/videos', async (req, res) => {
    try {
        await ensureConnected();
        const messages = await client.getMessages(channelId, { limit: 30 });
        const videos = [];

        for (const msg of messages) {
            if (msg.media && msg.media.document && msg.media.document.mimeType?.startsWith('video/')) {
                const doc = msg.media.document;
                const fileNameAttr = doc.attributes.find(a => a.className === 'DocumentAttributeFilename');
                const videoAttr = doc.attributes.find(a => a.className === 'DocumentAttributeVideo');

                videos.push({
                    id: msg.id,
                    title: fileNameAttr?.fileName || msg.message || `Video #${msg.id}`,
                    size: Number(doc.size),
                    duration: videoAttr ? videoAttr.duration : 0,
                    mimeType: doc.mimeType,
                    date: msg.date,
                });
            }
        }

        res.json(videos);
    } catch (err) {
        console.error('Gagal mengambil daftar video:', err);
        res.status(500).json({ error: 'Gagal mengambil daftar video dari Telegram' });
    }
});

app.get('/api/stream/:msgId', async (req, res) => {
    try {
        await ensureConnected();
        const msgId = Number(req.params.msgId);
        const messages = await client.getMessages(channelId, { ids: [msgId] });
        const msg = messages[0];

        if (!msg || !msg.media || !msg.media.document) {
            return res.status(404).send('Video tidak ditemukan');
        }

        const doc = msg.media.document;
        const fileSize = Number(doc.size);
        const range = req.headers.range;

        if (!range) {
            res.writeHead(200, {
                'Content-Length': fileSize,
                'Content-Type': doc.mimeType || 'video/mp4',
            });

            for await (const chunk of client.iterDownload({
                file: msg.media,
                requestSize: 512 * 1024,
            })) {
                res.write(chunk);
            }
            return res.end();
        }

        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10) || 0;
        const chunkSize = 3 * 1024 * 1024;
        const end = parts[1]
            ? Math.min(parseInt(parts[1], 10), fileSize - 1)
            : Math.min(start + chunkSize - 1, fileSize - 1);
        const contentLength = Math.max(0, end - start + 1);

        res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': contentLength,
            'Content-Type': doc.mimeType || 'video/mp4',
        });

        let downloaded = 0;
        for await (const chunk of client.iterDownload({
            file: msg.media,
            offset: bigInt(start),
            limit: contentLength,
            requestSize: 512 * 1024,
        })) {
            res.write(chunk);
            downloaded += chunk.length;
            if (downloaded >= contentLength) break;
        }
        res.end();
    } catch (err) {
        console.error('Stream error:', err);
        if (!res.headersSent) {
            res.status(500).send('Error streaming video');
        }
    }
});

process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
});

(async () => {
    const PORT = process.env.PORT || 3000;
    app.listen(PORT, () => console.log(`Server berjalan di port ${PORT}`));

    if (!rawSession) {
        console.warn('STRING_SESSION / TG_STRING_SESSION kosong. Isi di Variables Railway agar bisa konek ke Telegram.');
        return;
    }

    try {
        await client.connect();
        console.log('Berhasil terhubung ke Telegram dengan STRING_SESSION!');
    } catch (err) {
        console.error('Koneksi awal Telegram gagal (akan dicoba saat request masuk):', err);
    }
})();
