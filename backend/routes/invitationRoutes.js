const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  getMyInvitations,
  acceptInvitation,
  rejectInvitation
} = require('../controllers/invitationController');

router.use(authMiddleware);

// GET /api/invitations
router.get('/', getMyInvitations);

// POST /api/invitations/:invitationId/accept
router.post('/:invitationId/accept', acceptInvitation);

// POST /api/invitations/:invitationId/reject
router.post('/:invitationId/reject', rejectInvitation);

module.exports = router;
