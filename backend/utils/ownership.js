const supabase = require('../config/supabase');

/**
 * Format a Supabase trip record and attach its members for full backward compatibility
 */
const formatTripRecord = (trip, members = []) => {
  if (!trip) return null;

  const formattedMembers = members.map((m) => ({
    id: m.member_id || m.id,
    userId: m.member_id || m.id,
    memberId: m.member_id || m.id,
    authUserId: m.user_id || null,
    name: m.name,
    email: m.email || '',
    role: m.role ? m.role.toUpperCase() : 'MEMBER',
    status: m.status ? m.status.toUpperCase() : 'ACCEPTED'
  }));

  return {
    ...trip,
    id: trip.id,
    _id: trip.id,
    user: trip.user_id,
    userId: trip.user_id,
    user_id: trip.user_id,
    name: trip.name,
    destination: trip.destination,
    startDate: trip.start_date,
    start_date: trip.start_date,
    endDate: trip.end_date,
    end_date: trip.end_date,
    days: Number(trip.days),
    numberOfDays: Number(trip.days),
    budget: Number(trip.budget),
    numberOfTravelers: Number(trip.number_of_travelers) || formattedMembers.length,
    number_of_travelers: Number(trip.number_of_travelers) || formattedMembers.length,
    tripType: trip.trip_type || 'group',
    trip_type: trip.trip_type || 'group',
    ownerId: trip.user_id,
    createdBy: trip.created_by,
    created_by: trip.created_by,
    members: formattedMembers,
    createdAt: trip.created_at,
    created_at: trip.created_at,
    updatedAt: trip.updated_at,
    updated_at: trip.updated_at
  };
};

/**
 * Find an owned trip by its ID and user ID (strictly OWNER only)
 */
const findOwnedTrip = async (tripId, userId) => {
  if (!tripId || !userId) return null;

  const { data: trip, error } = await supabase
    .from('trips')
    .select('*')
    .eq('id', tripId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !trip) return null;

  const { data: members } = await supabase
    .from('trip_members')
    .select('*')
    .eq('trip_id', trip.id)
    .order('created_at', { ascending: true });

  return formatTripRecord(trip, members || []);
};

const findOwnedTripById = findOwnedTrip;

/**
 * Verify whether a user is the owner of a trip
 */
const isTripOwner = async (tripId, userId) => {
  if (!tripId || !userId) return false;
  const { data: trip } = await supabase
    .from('trips')
    .select('id')
    .eq('id', tripId)
    .eq('user_id', userId)
    .maybeSingle();
  return Boolean(trip);
};

/**
 * Find a trip accessible to the user (either OWNER or active MEMBER)
 */
const findAccessibleTrip = async (tripId, userId, userEmail = null) => {
  if (!tripId || !userId) return null;

  // 1. Check if owner
  const { data: trip, error } = await supabase
    .from('trips')
    .select('*')
    .eq('id', tripId)
    .maybeSingle();

  if (error || !trip) return null;

  if (trip.user_id === userId) {
    const { data: members } = await supabase
      .from('trip_members')
      .select('*')
      .eq('trip_id', trip.id)
      .order('created_at', { ascending: true });
    return formatTripRecord(trip, members || []);
  }

  // 2. Check if active member
  let query = supabase
    .from('trip_members')
    .select('*')
    .eq('trip_id', trip.id)
    .in('status', ['active', 'ACTIVE']);

  if (userEmail) {
    query = query.or(`user_id.eq.${userId},email.ilike.${userEmail.trim()}`);
  } else {
    query = query.eq('user_id', userId);
  }

  const { data: membership } = await query.maybeSingle();

  if (!membership) {
    return null;
  }

  // User has active membership, return trip and all members
  const { data: members } = await supabase
    .from('trip_members')
    .select('*')
    .eq('trip_id', trip.id)
    .order('created_at', { ascending: true });

  return formatTripRecord(trip, members || []);
};

module.exports = {
  findOwnedTrip,
  findOwnedTripById,
  findAccessibleTrip,
  isTripOwner,
  formatTripRecord
};
