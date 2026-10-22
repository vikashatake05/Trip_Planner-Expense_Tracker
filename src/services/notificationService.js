import api from './api';

/**
 * Get all notifications for current user
 */
export const getMyNotifications = async () => {
  const response = await api.get('/notifications');
  return response.data?.data || [];
};

/**
 * Mark a single notification as read
 */
export const markNotificationRead = async (id) => {
  const response = await api.patch(`/notifications/${id}/read`);
  return response.data?.data || response.data;
};

/**
 * Mark all notifications as read
 */
export const markAllNotificationsRead = async () => {
  const response = await api.patch('/notifications/read-all');
  return response.data;
};
