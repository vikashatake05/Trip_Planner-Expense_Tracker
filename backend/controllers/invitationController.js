const supabase = require('../config/supabase');
const { findOwnedTrip, isTripOwner } = require('../utils/ownership');

/**
 * Helper to normalize email
 */
const normalizeEmail = (email) => {
  if (!email || typeof email !== 'string') return '';
  return email.trim().toLowerCase();
};

/**
 * Format invitation record for client consumption
 */
const formatInvitation = (inv, trip = null, inviter = null) => {
  if (!inv) return null;
  return {
    id: inv.id,
    tripId: inv.trip_id,
    trip_id: inv.trip_id,
    invitedBy: inv.invited_by,
    invited_by: inv.invited_by,
    inviteeEmail: inv.invitee_email,
    invitee_email: inv.invitee_email,
    inviteeUserId: inv.invitee_user_id,
    invitee_user_id: inv.invitee_user_id,
    status: inv.status,
    createdAt: inv.created_at,
    created_at: inv.created_at,
    updatedAt: inv.updated_at,
    updated_at: inv.updated_at,
    expiresAt: inv.expires_at,
    expires_at: inv.expires_at,
    respondedAt: inv.responded_at,
    responded_at: inv.responded_at,
    trip: trip ? {
      id: trip.id,
      name: trip.name,
      destination: trip.destination,
      startDate: trip.start_date,
      endDate: trip.end_date,
      budget: Number(trip.budget),
      createdBy: trip.created_by
    } : null,
    inviter: inviter ? {
      id: inviter.id,
      name: inviter.name,
      email: inviter.email
    } : null
  };
};

/**
 * @desc    Send trip invitation (OWNER ONLY)
 * @route   POST /api/trips/:tripId/invitations
 */
const sendTripInvitation = async (req, res) => {
  try {
    const { tripId } = req.params;
    const { email } = req.body;

    const normalized = normalizeEmail(email);
    if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid recipient email address'
      });
    }

    // 1. Only trip owner can send invitations
    const ownedTrip = await findOwnedTrip(tripId, req.user.id);
    if (!ownedTrip) {
      return res.status(403).json({
        success: false,
        message: 'Only the trip owner can invite members to this trip'
      });
    }

    // 2. Prevent inviting yourself
    if (normalized === normalizeEmail(req.user.email)) {
      return res.status(400).json({
        success: false,
        message: 'You cannot invite yourself to your own trip'
      });
    }

    // 3. Check if user is already an active member of this trip
    const { data: existingActiveMember } = await supabase
      .from('trip_members')
      .select('*')
      .eq('trip_id', ownedTrip.id)
      .in('status', ['active', 'ACTIVE'])
      .ilike('email', normalized)
      .maybeSingle();

    if (existingActiveMember) {
      return res.status(400).json({
        success: false,
        message: 'User is already an active member of this trip'
      });
    }

    // 4. Check for duplicate pending invitation
    const { data: existingPendingInvite } = await supabase
      .from('trip_invitations')
      .select('*')
      .eq('trip_id', ownedTrip.id)
      .eq('status', 'pending')
      .ilike('invitee_email', normalized)
      .maybeSingle();

    if (existingPendingInvite) {
      // Check if expired
      if (new Date(existingPendingInvite.expires_at) > new Date()) {
        return res.status(400).json({
          success: false,
          message: 'A pending invitation has already been sent to this email'
        });
      } else {
        // Mark stale invitation as expired
        await supabase
          .from('trip_invitations')
          .update({ status: 'expired', updated_at: new Date().toISOString() })
          .eq('id', existingPendingInvite.id);
      }
    }

    // 5. Look up invitee user in Supabase Auth
    let inviteeUser = null;
    try {
      const { data: userLookup } = await supabase.auth.admin.listUsers();
      if (userLookup && userLookup.users) {
        inviteeUser = userLookup.users.find(
          (u) => normalizeEmail(u.email) === normalized
        );
      }
    } catch (err) {
      console.warn('Admin user lookup error:', err.message);
    }

    if (!inviteeUser) {
      return res.status(404).json({
        success: false,
        message: 'No registered user found with this email. Registered users only can be invited.'
      });
    }

    // Also check if member with this user_id is already active
    const { data: memberByUserId } = await supabase
      .from('trip_members')
      .select('*')
      .eq('trip_id', ownedTrip.id)
      .eq('user_id', inviteeUser.id)
      .in('status', ['active', 'ACTIVE'])
      .maybeSingle();

    if (memberByUserId) {
      return res.status(400).json({
        success: false,
        message: 'User is already an active member of this trip'
      });
    }

    // 6. Set 7-day expiration
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    // 7. Insert into trip_invitations
    const { data: newInvitation, error: insertError } = await supabase
      .from('trip_invitations')
      .insert({
        trip_id: ownedTrip.id,
        invited_by: req.user.id,
        invitee_email: normalized,
        invitee_user_id: inviteeUser.id,
        status: 'pending',
        expires_at: expiresAt
      })
      .select()
      .single();

    if (insertError) {
      return res.status(500).json({ success: false, message: insertError.message });
    }

    // 8. Generate notification for invitee
    await supabase.from('notifications').insert({
      user_id: inviteeUser.id,
      trip_id: ownedTrip.id,
      type: 'INVITATION_RECEIVED',
      title: 'New Trip Invitation',
      message: `${req.user.name || 'Trip Owner'} invited you to join "${ownedTrip.name}"`,
      is_read: false
    });

    res.status(201).json({
      success: true,
      message: 'Invitation sent successfully',
      data: formatInvitation(newInvitation, ownedTrip)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all invitations for a trip (OWNER ONLY)
 * @route   GET /api/trips/:tripId/invitations
 */
const getTripInvitations = async (req, res) => {
  try {
    const { tripId } = req.params;

    const ownedTrip = await findOwnedTrip(tripId, req.user.id);
    if (!ownedTrip) {
      return res.status(403).json({
        success: false,
        message: 'Only the trip owner can view trip invitations'
      });
    }

    const { data: invitations, error } = await supabase
      .from('trip_invitations')
      .select('*')
      .eq('trip_id', ownedTrip.id)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formatted = (invitations || []).map((inv) => formatInvitation(inv, ownedTrip));

    res.status(200).json({
      success: true,
      count: formatted.length,
      data: formatted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all pending invitations for the logged-in user
 * @route   GET /api/invitations
 */
const getMyInvitations = async (req, res) => {
  try {
    const userEmail = normalizeEmail(req.user.email);

    // Query invitations where invitee is current user
    const { data: invitations, error } = await supabase
      .from('trip_invitations')
      .select('*')
      .or(`invitee_user_id.eq.${req.user.id},invitee_email.ilike.${userEmail}`)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    // Check for expired pending invitations
    const now = new Date();
    const updatedList = [];

    for (const inv of (invitations || [])) {
      if (inv.status === 'pending' && new Date(inv.expires_at) < now) {
        await supabase
          .from('trip_invitations')
          .update({ status: 'expired', updated_at: now.toISOString() })
          .eq('id', inv.id);
        inv.status = 'expired';
      }
      updatedList.push(inv);
    }

    // Attach trip details
    const tripIds = Array.from(new Set(updatedList.map((i) => i.trip_id)));
    let tripsById = {};
    if (tripIds.length > 0) {
      const { data: trips } = await supabase
        .from('trips')
        .select('*')
        .in('id', tripIds);
      (trips || []).forEach((t) => {
        tripsById[t.id] = t;
      });
    }

    const formatted = updatedList.map((inv) =>
      formatInvitation(inv, tripsById[inv.trip_id])
    );

    res.status(200).json({
      success: true,
      count: formatted.length,
      data: formatted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Accept trip invitation (ATOMIC)
 * @route   POST /api/invitations/:invitationId/accept
 */
const acceptInvitation = async (req, res) => {
  try {
    const { invitationId } = req.params;
    const userEmail = normalizeEmail(req.user.email);
    const userId = req.user.id;
    const userName = req.user.name || userEmail.split('@')[0];

    // Attempt atomic Postgres RPC execution first
    const { data: rpcResult, error: rpcError } = await supabase.rpc(
      'accept_trip_invitation',
      {
        p_invitation_id: invitationId,
        p_user_id: userId,
        p_user_name: userName,
        p_user_email: userEmail
      }
    );

    if (!rpcError && rpcResult) {
      if (!rpcResult.success) {
        return res.status(400).json({
          success: false,
          message: rpcResult.message
        });
      }

      return res.status(200).json({
        success: true,
        message: rpcResult.message,
        data: {
          tripId: rpcResult.trip_id,
          memberId: rpcResult.member_id
        }
      });
    }

    // Application-level atomic fallback if RPC is not yet registered in Postgres
    // 1. Fetch invitation
    const { data: inv, error: invError } = await supabase
      .from('trip_invitations')
      .select('*')
      .eq('id', invitationId)
      .maybeSingle();

    if (invError || !inv) {
      return res.status(404).json({ success: false, message: 'Invitation not found' });
    }

    // 2. Validate recipient
    if (inv.invitee_user_id && inv.invitee_user_id !== userId) {
      return res.status(403).json({
        success: false,
        message: 'This invitation was addressed to a different account'
      });
    }

    if (normalizeEmail(inv.invitee_email) !== userEmail) {
      return res.status(403).json({
        success: false,
        message: 'This invitation email does not match your account email'
      });
    }

    // 3. Validate status
    if (inv.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Invitation is already ${inv.status}`
      });
    }

    // 4. Validate expiration
    if (new Date(inv.expires_at) < new Date()) {
      await supabase
        .from('trip_invitations')
        .update({ status: 'expired', updated_at: new Date().toISOString() })
        .eq('id', inv.id);

      return res.status(400).json({
        success: false,
        message: 'Invitation has expired'
      });
    }

    // 5. Fetch trip
    const { data: trip } = await supabase
      .from('trips')
      .select('*')
      .eq('id', inv.trip_id)
      .maybeSingle();

    if (!trip) {
      return res.status(404).json({ success: false, message: 'Trip no longer exists' });
    }

    // 6. Check existing membership
    const { data: existingMember } = await supabase
      .from('trip_members')
      .select('*')
      .eq('trip_id', inv.trip_id)
      .ilike('email', userEmail)
      .maybeSingle();

    let resolvedMemberId;

    if (existingMember) {
      resolvedMemberId = existingMember.member_id;
      await supabase
        .from('trip_members')
        .update({
          user_id: userId,
          name: userName || existingMember.name,
          status: 'active',
          role: 'member'
        })
        .eq('id', existingMember.id);
    } else {
      resolvedMemberId = `usr_${userId.replace(/-/g, '')}`;
      await supabase.from('trip_members').insert({
        trip_id: inv.trip_id,
        member_id: resolvedMemberId,
        user_id: userId,
        name: userName,
        email: userEmail,
        role: 'member',
        status: 'active'
      });
    }

    // 7. Update invitation to accepted
    await supabase
      .from('trip_invitations')
      .update({
        status: 'accepted',
        responded_at: new Date().toISOString(),
        invitee_user_id: userId,
        updated_at: new Date().toISOString()
      })
      .eq('id', inv.id);

    // 8. Update traveler count
    const { count: memberCount } = await supabase
      .from('trip_members')
      .select('*', { count: 'exact', head: true })
      .eq('trip_id', inv.trip_id)
      .in('status', ['active', 'ACTIVE']);

    await supabase
      .from('trips')
      .update({ number_of_travelers: memberCount || 1, updated_at: new Date().toISOString() })
      .eq('id', inv.trip_id);

    // 9. Notify trip owner
    await supabase.from('notifications').insert({
      user_id: inv.invited_by,
      trip_id: inv.trip_id,
      type: 'INVITATION_ACCEPTED',
      title: 'Invitation Accepted',
      message: `${userName} accepted the invitation to join "${trip.name}"`,
      is_read: false
    });

    res.status(200).json({
      success: true,
      message: 'Invitation accepted successfully',
      data: {
        tripId: inv.trip_id,
        memberId: resolvedMemberId
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Reject trip invitation
 * @route   POST /api/invitations/:invitationId/reject
 */
const rejectInvitation = async (req, res) => {
  try {
    const { invitationId } = req.params;
    const userEmail = normalizeEmail(req.user.email);
    const userId = req.user.id;

    const { data: inv, error } = await supabase
      .from('trip_invitations')
      .select('*')
      .eq('id', invitationId)
      .maybeSingle();

    if (error || !inv) {
      return res.status(404).json({ success: false, message: 'Invitation not found' });
    }

    // Validate recipient
    if (inv.invitee_user_id && inv.invitee_user_id !== userId) {
      return res.status(403).json({
        success: false,
        message: 'This invitation was addressed to a different account'
      });
    }

    if (normalizeEmail(inv.invitee_email) !== userEmail) {
      return res.status(403).json({
        success: false,
        message: 'This invitation email does not match your account email'
      });
    }

    if (inv.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot reject an invitation that is already ${inv.status}`
      });
    }

    // Mark as rejected
    const now = new Date().toISOString();
    await supabase
      .from('trip_invitations')
      .update({
        status: 'rejected',
        responded_at: now,
        updated_at: now
      })
      .eq('id', inv.id);

    // Fetch trip to get name
    const { data: trip } = await supabase
      .from('trips')
      .select('name')
      .eq('id', inv.trip_id)
      .maybeSingle();

    const tripName = trip ? trip.name : 'your trip';

    // Notify trip owner
    await supabase.from('notifications').insert({
      user_id: inv.invited_by,
      trip_id: inv.trip_id,
      type: 'INVITATION_REJECTED',
      title: 'Invitation Declined',
      message: `${req.user.name || userEmail} declined the invitation to join "${tripName}"`,
      is_read: false
    });

    res.status(200).json({
      success: true,
      message: 'Invitation rejected successfully'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Revoke pending invitation (OWNER ONLY)
 * @route   DELETE /api/trips/:tripId/invitations/:invitationId
 */
const revokeInvitation = async (req, res) => {
  try {
    const { tripId, invitationId } = req.params;

    const ownedTrip = await findOwnedTrip(tripId, req.user.id);
    if (!ownedTrip) {
      return res.status(403).json({
        success: false,
        message: 'Only the trip owner can revoke invitations'
      });
    }

    const { data: inv, error } = await supabase
      .from('trip_invitations')
      .select('*')
      .eq('id', invitationId)
      .eq('trip_id', ownedTrip.id)
      .maybeSingle();

    if (error || !inv) {
      return res.status(404).json({ success: false, message: 'Invitation not found' });
    }

    if (inv.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot revoke an invitation that is already ${inv.status}`
      });
    }

    const now = new Date().toISOString();
    await supabase
      .from('trip_invitations')
      .update({
        status: 'revoked',
        updated_at: now
      })
      .eq('id', inv.id);

    // Notify invitee if registered
    if (inv.invitee_user_id) {
      await supabase.from('notifications').insert({
        user_id: inv.invitee_user_id,
        trip_id: ownedTrip.id,
        type: 'INVITATION_REVOKED',
        title: 'Invitation Revoked',
        message: `Your invitation to join "${ownedTrip.name}" has been revoked by the owner`,
        is_read: false
      });
    }

    res.status(200).json({
      success: true,
      message: 'Invitation revoked successfully'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  sendTripInvitation,
  getTripInvitations,
  getMyInvitations,
  acceptInvitation,
  rejectInvitation,
  revokeInvitation
};
