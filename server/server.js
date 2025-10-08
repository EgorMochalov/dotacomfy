// server.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const path = require('path');
const { sequelize } = require('./src/models');
const config = require('./src/config/config');
const errorHandler = require('./src/middleware/errorHandler');
const redisClient = require('./src/config/redis');

// Импорт маршрутов
const routes = require('./src/routes');

// Импорт сервисов
const onlineStatusService = require('./src/services/onlineStatusService');
const searchStatusCleanup = require('./src/jobs/searchStatusCleanup');
const onlineStatusCleanup = require('./src/jobs/onlineStatusCleanup');

// Импорт WebSocket обработчиков
const chatHandlers = require('./src/sockets/chatHandlers');

const app = express();
const server = http.createServer(app);

// Настройка CORS
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Статические файлы (для загруженных аватарков)
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// API Routes
app.use('/api', routes);

// Health check
app.get('/health', async (req, res) => {
  try {
    // Проверяем подключение к базе данных
    await sequelize.authenticate();
    
    // Проверяем подключение к Redis
    await redisClient.set('healthcheck', 'ok', 10);
    const redisStatus = await redisClient.get('healthcheck');

    res.json({
      status: 'OK',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      database: 'connected',
      redis: redisStatus === 'ok' ? 'connected' : 'disconnected',
      environment: config.nodeEnv
    });
  } catch (error) {
    res.status(503).json({
      status: 'ERROR',
      timestamp: new Date().toISOString(),
      error: error.message
    });
  }
});

// WebSocket настройка
const io = socketIo(server, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    methods: ['GET', 'POST']
  }
});

// Middleware для аутентификации WebSocket
io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  
  if (!token) {
    return next(new Error('Authentication error'));
  }

  try {
    // В реальном приложении здесь должна быть проверка JWT токена
    // Для демонстрации используем простую проверку
    const userId = socket.handshake.auth.userId;
    const username = socket.handshake.auth.username;
    
    if (!userId || !username) {
      return next(new Error('Invalid authentication data'));
    }

    socket.userId = userId;
    socket.username = username;
    next();
  } catch (error) {
    next(new Error('Authentication failed'));
  }
});

// Инициализация WebSocket обработчиков
chatHandlers(io);

// Сохраняем io instance в app для доступа из контроллеров
app.set('io', io);

// Обработка ошибок
app.use(errorHandler);

// Обработка несуществующих маршрутов
app.use('*', (req, res) => {
  res.status(404).json({
    error: 'Route not found',
    message: `The route ${req.originalUrl} does not exist`
  });
});

// Запуск сервера
const startServer = async () => {
  try {
    // Проверяем подключение к базе данных
    await sequelize.authenticate();
    console.log('✅ Database connection established');

    // Проверяем подключение к Redis
    await redisClient.connect();
    console.log('✅ Redis connection established');

    // Запускаем фоновые задачи
    searchStatusCleanup.start();
    onlineStatusCleanup.start();
    console.log('✅ Background jobs started');

    const PORT = config.port;
    server.listen(PORT, () => {
      console.log('🚀 Server started successfully');
      console.log(`📍 Environment: ${config.nodeEnv}`);
      console.log(`📍 Port: ${PORT}`);
      console.log(`📍 Health check: http://localhost:${PORT}/health`);
      console.log(`📍 API Base URL: http://localhost:${PORT}/api`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

// Обработка graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully');
  
  server.close(async () => {
    await sequelize.close();
    await redisClient.quit();
    console.log('Server shut down');
    process.exit(0);
  });
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, shutting down gracefully');
  
  server.close(async () => {
    await sequelize.close();
    await redisClient.quit();
    console.log('Server shut down');
    process.exit(0);
  });
});

startServer();