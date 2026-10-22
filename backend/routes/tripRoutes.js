const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const {
  createTrip,
  getAllTrips,
  getTripById,
  updateTrip,
  deleteTrip,
  getTripSummary,
  getTripMembers,
  updateTripMembers
} = require('../controllers/tripController');

const {
  sendTripInvitation,
  getTripInvitations,
  revokeInvitation
} = require('../controllers/invitationController');

router.use(authMiddleware);

// Base trip endpoints
router.post('/', createTrip);
router.get('/', getAllTrips);
router.get('/:tripId/members', getTripMembers);
router.patch('/:tripId/members', updateTripMembers);
router.get('/:id', getTripById);
router.patch('/:id', updateTrip);
router.delete('/:id', deleteTrip);
router.get('/:tripId/summary', getTripSummary);

// Trip-specific invitation endpoints
router.post('/:tripId/invitations', sendTripInvitation);
router.get('/:tripId/invitations', getTripInvitations);
router.delete('/:tripId/invitations/:invitationId', revokeInvitation);

module.exports = router;
