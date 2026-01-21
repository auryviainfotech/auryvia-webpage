/* ===============================
   SERVER.JS - FINAL PRODUCTION READY
   (Includes Login, Hybrid Chat, Admin & MongoDB)
   =============================== */
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(__dirname)); 

// --- 1. MONGODB CONNECTION ---
const MONGO_URI = process.env.MONGO_URI;

mongoose.connect(MONGO_URI)
  .then(() => console.log('✅ Connected to Cloud Database (Atlas)'))
  .catch(err => console.log('❌ DB Connection Error:', err.message));

// --- 2. DATABASE MODELS ---
const Chat = mongoose.model('Chat', new mongoose.Schema({
  socketId: String,
  name: { type: String, default: 'Guest' },
  email: { type: String, default: '' },
  messages: [{ sender: String, text: String, timestamp: { type: Date, default: Date.now } }],
  isAdminActive: { type: Boolean, default: false },
  lastUpdated: { type: Date, default: Date.now }
}));

const Contact = mongoose.model('Contact', new mongoose.Schema({
  name: String, email: String, subject: String, message: String, date: { type: Date, default: Date.now }
}));

const Appointment = mongoose.model('Appointment', new mongoose.Schema({
  name: String, email: String, phone: String, type: String, date: String, slot: Object,
  createdAt: { type: Date, default: Date.now }
}));

// --- 3. SOCKET.IO LOGIC ---
io.on('connection', (socket) => {
  
  // A. Handle Admin Connection
  socket.on('admin_connected', async () => {
      const chats = await Chat.find({}).sort({ lastUpdated: -1 });
      socket.emit('admin_update_userlist', chats);
  });

  // B. User Join (Updates Name/Email)
    // 1. UPDATED: User Join (Fixes Manual vs Google Mismatch)
    socket.on('user_join', async (userData) => {
    try {
      let chat;
      // 🔴 FIX: Force email to lowercase so 'Hemanth' matches 'hemanth'
      const safeEmail = (userData && userData.email) ? userData.email.toLowerCase().trim() : '';

      // A. Try to find OLD chat history using the lowercase email
      if (safeEmail) {
        chat = await Chat.findOne({ email: safeEmail });
        if (chat) {
          // FOUND OLD CHAT!
          chat.socketId = socket.id; // Update to current connection
          chat.name = userData.name; // Update name
          await chat.save();
          // Send history back to user
          socket.emit('chat_history', chat.messages);
        }
      }

      // B. If no old chat found, handle as New User
      if (!chat) {
        // Check if there's a guest session for this specific tab
        chat = await Chat.findOne({ socketId: socket.id });
        if (chat) {
          // Convert Guest -> Registered
          if (userData) {
            chat.name = userData.name;
            chat.email = safeEmail; // Save as lowercase
          }
          await chat.save();
        } else {
          // Create brand new session
          chat = new Chat({ 
            socketId: socket.id,
            name: userData ? userData.name : 'Guest',
            email: safeEmail // Save as lowercase
          }); 
          await chat.save(); 
        }
      }

      // Notify Admins
      const allChats = await Chat.find({}).sort({ lastUpdated: -1 });
      io.emit('admin_update_userlist', allChats);
    } catch (e) { console.error(e); }
    });

  // C. User Sends Message
  socket.on('send_message', async (data) => {
    try {
        let chat = await Chat.findOne({ socketId: socket.id });
        if (!chat) chat = new Chat({ socketId: socket.id });

        chat.messages.push({ sender: 'user', text: data.message });
        chat.lastUpdated = Date.now();
        await chat.save();

        io.emit('admin_receive_message', { socketId: socket.id, message: data.message, sender: 'user' });
        
        const allChats = await Chat.find({}).sort({ lastUpdated: -1 });
        io.emit('admin_update_userlist', allChats);

        // Hybrid Logic
        if (chat.isAdminActive) {
            console.log(`Admin Active: Bot muted for ${socket.id}`);
        } else {
            setTimeout(async () => {
                const botReply = getAutoReply(data.message);
                chat.messages.push({ sender: 'bot', text: botReply });
                await chat.save();
                socket.emit('receive_message', { text: botReply, sender: 'bot' });
                io.emit('admin_receive_message', { socketId: socket.id, message: botReply, sender: 'bot' });
            }, 1500);
        }
    } catch (e) { console.error(e); }
  });

  // D. Admin Actions
  socket.on('admin_join_chat', async (id) => {
    await Chat.findOneAndUpdate({ socketId: id }, { isAdminActive: true });
  });

  socket.on('admin_leave_chat', async (id) => {
    await Chat.findOneAndUpdate({ socketId: id }, { isAdminActive: false });
  });

  socket.on('admin_send_message', async (data) => {
    const chat = await Chat.findOne({ socketId: data.targetSocketId });
    if (chat) {
      chat.messages.push({ sender: 'admin', text: data.message });
      await chat.save();
      io.to(data.targetSocketId).emit('receive_message', { text: data.message, sender: 'admin' });
    }
  });
});

function getAutoReply(msg) {
  msg = msg.toLowerCase();
  if (msg.includes('price') || msg.includes('cost')) return "Our pricing depends on scope. Shall we book a call?";
  if (msg.includes('hello') || msg.includes('hi')) return "Hi! Welcome to Ayurvia. How can I help?";
  return "Thanks! An agent will be with you shortly.";
}

// --- 4. ADMIN LOGIN ROUTE ---
// --- ADMIN LOGIN ROUTE ---
app.post('/api/admin/login', (req, res) => {
    const { password } = req.body;
    const ADMIN_PASSWORD = process.env.ADMIN_PASS || "Ayurvia2026"; // Fallback if .env fails

    if (password === ADMIN_PASSWORD) {
        res.json({ success: true });
    } else {
        res.json({ success: false });
    }
});

// --- 5. API ROUTES ---
app.post('/api/contact', async (req, res) => {
  try {
    await new Contact(req.body).save();
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/appointments', async (req, res) => {
  try {
    await new Appointment(req.body).save();
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/admin/dashboard-data', async (req, res) => {
  try {
    const contacts = await Contact.find().sort({ date: -1 });
    const appointments = await Appointment.find().sort({ createdAt: -1 });
    res.json({ contacts, appointments });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

server.listen(PORT, () => {
  console.log(`\n🚀 Server running on http://localhost:${PORT}`);
});