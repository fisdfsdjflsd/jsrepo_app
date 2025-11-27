const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.static('public'));

// Initialize SQLite database
const db = new sqlite3.Database('./tank_data.db', (err) => {
  if (err) {
    console.error('Error opening database:', err);
  } else {
    console.log('Connected to SQLite database');
    initDatabase();
  }
});

// Create tables if they don't exist
function initDatabase() {
  db.run(`CREATE TABLE IF NOT EXISTS config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kp REAL NOT NULL,
    ki REAL NOT NULL,
    kd REAL NOT NULL,
    t_lag INTEGER NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    current_level REAL NOT NULL,
    target_level REAL NOT NULL,
    avg_delay REAL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);

  console.log('Database tables initialized');
}

// API Routes

// POST /api/config - Store PID configuration (sent at startup)
app.post('/api/config', (req, res) => {
  const { kp, ki, kd, t_lag } = req.body;

  if (kp === undefined || ki === undefined || kd === undefined || t_lag === undefined) {
    return res.status(400).json({ error: 'Missing required fields: kp, ki, kd, t_lag' });
  }

  const query = `INSERT INTO config (kp, ki, kd, t_lag) VALUES (?, ?, ?, ?)`;
  
  db.run(query, [kp, ki, kd, t_lag], function(err) {
    if (err) {
      console.error('Error inserting config:', err);
      return res.status(500).json({ error: 'Database error' });
    }
    console.log(`Config stored: Kp=${kp}, Ki=${ki}, Kd=${kd}, T_LAG=${t_lag}`);
    res.json({ 
      success: true, 
      id: this.lastID,
      message: 'Configuration stored successfully' 
    });
  });
});

// GET /api/config - Get latest configuration
app.get('/api/config', (req, res) => {
  const query = `SELECT * FROM config ORDER BY timestamp DESC LIMIT 1`;
  
  db.get(query, [], (err, row) => {
    if (err) {
      console.error('Error fetching config:', err);
      return res.status(500).json({ error: 'Database error' });
    }
    if (!row) {
      return res.json({ message: 'No configuration found' });
    }
    res.json(row);
  });
});

// POST /api/measurement - Store periodic measurement data
app.post('/api/measurement', (req, res) => {
  const { current_level, target_level, avg_delay } = req.body;

  if (current_level === undefined || target_level === undefined) {
    return res.status(400).json({ error: 'Missing required fields: current_level, target_level' });
  }

  // avg_delay can be null if no acks received
  const delayValue = avg_delay !== undefined && avg_delay !== null ? avg_delay : null;

  const query = `INSERT INTO measurements (current_level, target_level, avg_delay) VALUES (?, ?, ?)`;
  
  db.run(query, [current_level, target_level, delayValue], function(err) {
    if (err) {
      console.error('Error inserting measurement:', err);
      return res.status(500).json({ error: 'Database error' });
    }
    console.log(`Measurement stored: Level=${current_level}%, Target=${target_level}%, Delay=${delayValue}ms`);
    res.json({ 
      success: true, 
      id: this.lastID,
      message: 'Measurement stored successfully' 
    });
  });
});

// GET /api/measurements - Get recent measurements (last hour by default)
app.get('/api/measurements', (req, res) => {
  const hours = parseInt(req.query.hours) || 1;
  const query = `
    SELECT * FROM measurements 
    WHERE timestamp >= datetime('now', '-${hours} hours')
    ORDER BY timestamp ASC
  `;
  
  db.all(query, [], (err, rows) => {
    if (err) {
      console.error('Error fetching measurements:', err);
      return res.status(500).json({ error: 'Database error' });
    }
    res.json(rows);
  });
});

// GET /api/stats - Get statistics about measurements
app.get('/api/stats', (req, res) => {
  const query = `
    SELECT 
      AVG(CASE WHEN avg_delay IS NOT NULL THEN avg_delay END) as avg_delay_overall,
      COUNT(CASE WHEN avg_delay IS NULL THEN 1 END) as na_count,
      COUNT(*) as total_count,
      MIN(timestamp) as first_measurement,
      MAX(timestamp) as last_measurement
    FROM measurements
    WHERE timestamp >= datetime('now', '-1 hours')
  `;
  
  db.get(query, [], (err, row) => {
    if (err) {
      console.error('Error fetching stats:', err);
      return res.status(500).json({ error: 'Database error' });
    }
    res.json(row);
  });
});

// Serve HTML pages
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/config', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'config.html'));
});

app.get('/history', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'history.html'));
});

// Start server
app.listen(PORT, () => {
  console.log(`========================================`);
  console.log(`  ESP32 Tank Monitor Server`);
  console.log(`========================================`);
  console.log(`Server running on port ${PORT}`);
  console.log(`Access at: http://localhost:${PORT}`);
  console.log(`API Endpoints:`);
  console.log(`  POST /api/config - Store PID config`);
  console.log(`  GET  /api/config - Get latest config`);
  console.log(`  POST /api/measurement - Store measurement`);
  console.log(`  GET  /api/measurements - Get measurements`);
  console.log(`  GET  /api/stats - Get statistics`);
  console.log(`========================================`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  db.close((err) => {
    if (err) {
      console.error('Error closing database:', err);
    } else {
      console.log('Database connection closed');
    }
    process.exit(0);
  });
});