import api from './api';

/**
 * Send an invitation to join a trip (Trip Owner only)
 */
export const createInvitation = async (tripId, memberData) => {
  const response = await api.post(`/trips/${tripId}/invitations`, {
    email: memberData.email,
    name: memberData.name
  });
  return response.data?.data || response.data;
};

/**
 * Get all invitations for a specific trip (Trip Owner only)
 */
export const getTripInvitations = async (tripId) => {
  const response = await api.get(`/trips/${tripId}/invitations`);
  return response.data?.data || [];
};

/**
 * Get all invitations received by current user
 */
export const getMyInvitations = async () => {
  const response = await api.get('/invitations');
  return response.data?.data || [];
};

/**
 * Accept a trip invitation
 */
export const acceptInvitation = async (invitationId) => {
  const response = await api.post(`/invitations/${invitationId}/accept`);
  return response.data?.data || response.data;
};

/**
 * Reject / decline a trip invitation
 */
export const declineInvitation = async (invitationId) => {
  const response = await api.post(`/invitations/${invitationId}/reject`);
  return response.data;
};

/**
 * Revoke a pending trip invitation (Trip Owner only)
 */
export const revokeInvitation = async (tripId, invitationId) => {
  const response = await api.delete(`/trips/${tripId}/invitations/${invitationId}`);
  return response.data;
};

/**
 * Backward compatibility aliases for existing Invitation view
 */
export const getInvitationByToken = async (idOrToken) => {
  // Try fetching user invitations and finding the matching ID
  try {
    const invites = await getMyInvitations();
    const found = invites.find((i) => i.id === idOrToken || i.token === idOrToken);
    if (found) {
      return { invitation: found, trip: found.trip };
    }
  } catch (err) {
    console.warn('Failed to fetch invitation by token:', err.message);
  }
  return { invitation: { id: idOrToken }, trip: null };
};
