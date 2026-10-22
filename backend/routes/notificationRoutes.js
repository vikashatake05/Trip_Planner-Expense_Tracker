const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead
} = require('../controllers/notificationController');

router.use(authMiddleware);

// GET /api/notifications
router.get('/', getMyNotifications);

// PATCH /api/notifications/read-all
router.patch('/read-all', markAllNotificationsRead);

// PATCH /api/notifications/:id/read
router.patch('/:id/read', markNotificationRead);

module.exports = router;
