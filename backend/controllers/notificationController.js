const supabase = require('../config/supabase');

/**
 * Format notification record for client interoperability
 */
const formatNotification = (notif) => {
  if (!notif) return null;
  const isRead = Boolean(notif.is_read);

  return {
    ...notif,
    id: notif.id,
    userId: notif.user_id,
    user_id: notif.user_id,
    tripId: notif.trip_id,
    trip_id: notif.trip_id,
    type: notif.type,
    title: notif.title,
    message: notif.message,
    description: notif.message,
    read: isRead,
    isRead: isRead,
    is_read: isRead,
    date: notif.created_at,
    createdAt: notif.created_at,
    created_at: notif.created_at,
    link: notif.trip_id ? `/trips/${notif.trip_id}` : '/notifications'
  };
};

/**
 * @desc    Get all notifications for logged-in user
 * @route   GET /api/notifications
 */
const getMyNotifications = async (req, res) => {
  try {
    const { data: notifications, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formatted = (notifications || []).map(formatNotification);

    res.status(200).json({
      success: true,
      count: formatted.length,
      unreadCount: formatted.filter((n) => !n.read).length,
      data: formatted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Mark a single notification as read
 * @route   PATCH /api/notifications/:id/read
 */
const markNotificationRead = async (req, res) => {
  try {
    const { id } = req.params;

    const { data: updated, error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', id)
      .eq('user_id', req.user.id)
      .select()
      .maybeSingle();

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    res.status(200).json({
      success: true,
      message: 'Notification marked as read',
      data: formatNotification(updated)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Mark all notifications as read for logged-in user
 * @route   PATCH /api/notifications/read-all
 */
const markAllNotificationsRead = async (req, res) => {
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', req.user.id)
      .eq('is_read', false);

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    res.status(200).json({
      success: true,
      message: 'All notifications marked as read'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getMyNotifications,
  markNotificationRead,
  markAllNotificationsRead
};
