const supabase = require('../config/supabase');
const {
  findOwnedTrip,
  findOwnedTripById,
  findAccessibleTrip,
  isTripOwner,
  formatTripRecord
} = require('../utils/ownership');

/**
 * Normalize and validate member list ensuring the owner is included
 */
const getMemberList = (members, user) => {
  const ownerId = String(user.id || user._id);
  const owner = {
    id: ownerId,
    userId: ownerId,
    name: user.name,
    email: user.email,
    role: 'OWNER',
    status: 'ACTIVE'
  };

  const suppliedMembers = Array.isArray(members) && members.length > 0 ? members : [];
  const normalized = suppliedMembers.map((member, idx) => ({
    id: member.id || member.userId || member.member_id || `usr_${Date.now()}_${idx}`,
    name: String(member.name || '').trim(),
    email: String(member.email || '').trim().toLowerCase(),
    role: member.role || 'MEMBER',
    status: member.status || 'ACTIVE'
  }));

  if (normalized.some((member) => !member.name || !member.email)) {
    throw new Error('Each trip member must have a name and email');
  }

  return [owner, ...normalized.filter((member) => member.email.toLowerCase() !== owner.email.toLowerCase())];
};

/**
 * @desc    Create a new trip
 * @route   POST /api/trips
 */
const createTrip = async (req, res) => {
  try {
    const {
      name,
      destination,
      startDate,
      endDate,
      days,
      numberOfDays,
      budget,
      tripType,
      members,
      numberOfTravelers
    } = req.body;

    const numDays = Number(days || numberOfDays);

    if (!name || !destination || !startDate || !endDate || !budget || !numDays) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, destination, startDate, endDate, days, and budget'
      });
    }

    if (Number(budget) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Budget must be greater than 0'
      });
    }

    if (numDays < 1) {
      return res.status(400).json({
        success: false,
        message: 'Days must be at least 1'
      });
    }

    const type = tripType ? String(tripType).toLowerCase() : 'group';
    if (!['solo', 'group'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Trip type must be "solo" or "group"'
      });
    }

    const memberList = getMemberList(members, req.user);

    const { data: newTrip, error: tripError } = await supabase
      .from('trips')
      .insert({
        user_id: req.user.id,
        name: name.trim(),
        destination: destination.trim(),
        start_date: startDate,
        end_date: endDate,
        days: numDays,
        budget: Number(budget),
        number_of_travelers: Number(numberOfTravelers) || memberList.length,
        trip_type: type,
        created_by: req.user.name
      })
      .select()
      .single();

    if (tripError) {
      return res.status(500).json({ success: false, message: tripError.message });
    }

    // Insert members into trip_members table with user_id linked for owner
    const memberRows = memberList.map((m) => {
      const isOwner = m.email.toLowerCase() === req.user.email.toLowerCase() || m.id === req.user.id;
      return {
        trip_id: newTrip.id,
        member_id: m.id,
        user_id: isOwner ? req.user.id : null,
        name: m.name,
        email: m.email || '',
        role: isOwner ? 'OWNER' : (m.role || 'MEMBER'),
        status: isOwner ? 'active' : 'active'
      };
    });

    const { error: memberError } = await supabase.from('trip_members').insert(memberRows);
    if (memberError) {
      await supabase.from('trips').delete().eq('id', newTrip.id);
      return res.status(500).json({ success: false, message: memberError.message });
    }

    const formatted = formatTripRecord(newTrip, memberRows);

    res.status(201).json({
      success: true,
      message: 'Trip created successfully',
      data: formatted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all trips (owned + shared accepted trips)
 * @route   GET /api/trips
 */
const getAllTrips = async (req, res) => {
  try {
    // 1. Fetch trips owned by user
    const { data: ownedTrips, error: ownedError } = await supabase
      .from('trips')
      .select('*')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false });

    if (ownedError) {
      return res.status(500).json({ success: false, message: ownedError.message });
    }

    // 2. Fetch shared trips where user is an active member
    const userEmail = (req.user.email || '').trim().toLowerCase();
    let memberQuery = supabase
      .from('trip_members')
      .select('trip_id')
      .in('status', ['active', 'ACTIVE']);

    if (userEmail) {
      memberQuery = memberQuery.or(`user_id.eq.${req.user.id},email.ilike.${userEmail}`);
    } else {
      memberQuery = memberQuery.eq('user_id', req.user.id);
    }

    const { data: sharedMemberships, error: memberErr } = await memberQuery;
    if (memberErr) {
      console.warn('Could not query shared memberships:', memberErr.message);
    }

    const sharedTripIds = (sharedMemberships || [])
      .map((m) => m.trip_id)
      .filter((id) => !(ownedTrips || []).some((t) => t.id === id));

    let sharedTrips = [];
    if (sharedTripIds.length > 0) {
      const { data: fetchedShared } = await supabase
        .from('trips')
        .select('*')
        .in('id', sharedTripIds)
        .order('created_at', { ascending: false });
      sharedTrips = fetchedShared || [];
    }

    // Combine owned and shared trips
    const allTrips = [...(ownedTrips || []), ...sharedTrips];

    // Deduplicate by id and sort by created_at descending
    const tripMap = new Map();
    allTrips.forEach((t) => tripMap.set(t.id, t));
    const uniqueTrips = Array.from(tripMap.values()).sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at)
    );

    const tripIds = uniqueTrips.map((t) => t.id);
    let allMembers = [];
    if (tripIds.length > 0) {
      const { data: membersData } = await supabase
        .from('trip_members')
        .select('*')
        .in('trip_id', tripIds)
        .order('created_at', { ascending: true });
      allMembers = membersData || [];
    }

    const membersByTrip = {};
    allMembers.forEach((m) => {
      if (!membersByTrip[m.trip_id]) membersByTrip[m.trip_id] = [];
      membersByTrip[m.trip_id].push(m);
    });

    const formattedTrips = uniqueTrips.map((t) =>
      formatTripRecord(t, membersByTrip[t.id] || [])
    );

    res.status(200).json({
      success: true,
      count: formattedTrips.length,
      data: formattedTrips
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get single trip by ID (accessible by owner and active members)
 * @route   GET /api/trips/:id
 */
const getTripById = async (req, res) => {
  try {
    const { id } = req.params;
    const trip = await findAccessibleTrip(id, req.user.id, req.user.email);

    if (!trip) {
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    res.status(200).json({ success: true, data: trip });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update a trip (OWNER ONLY)
 * @route   PATCH /api/trips/:id
 */
const updateTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, destination, startDate, endDate, days, numberOfDays, budget, tripType, members } = req.body;

    if (budget !== undefined && Number(budget) <= 0) {
      return res.status(400).json({ success: false, message: 'Budget must be greater than 0' });
    }

    const ownedTrip = await findOwnedTripById(id, req.user.id);
    if (!ownedTrip) {
      // Check if user is a member to give distinct 403 vs 404
      const accessibleTrip = await findAccessibleTrip(id, req.user.id, req.user.email);
      if (accessibleTrip) {
        return res.status(403).json({ success: false, message: 'Only the trip owner can update trip details' });
      }
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    const updateData = {};
    if (name !== undefined) updateData.name = name.trim();
    if (destination !== undefined) updateData.destination = destination.trim();
    if (startDate !== undefined) updateData.start_date = startDate;
    if (endDate !== undefined) updateData.end_date = endDate;
    if (days !== undefined || numberOfDays !== undefined) {
      updateData.days = Number(days || numberOfDays);
    }
    if (budget !== undefined) updateData.budget = Number(budget);
    if (tripType !== undefined) updateData.trip_type = String(tripType).toLowerCase();
    if (req.body.numberOfTravelers !== undefined) {
      updateData.number_of_travelers = Number(req.body.numberOfTravelers);
    }
    updateData.updated_at = new Date().toISOString();

    let updatedMemberList = ownedTrip.members;
    if (members !== undefined) {
      updatedMemberList = getMemberList(members, req.user);
      updateData.number_of_travelers = updatedMemberList.length;

      await supabase.from('trip_members').delete().eq('trip_id', ownedTrip.id);
      const memberRows = updatedMemberList.map((m) => {
        const isOwner = m.email.toLowerCase() === req.user.email.toLowerCase() || m.id === req.user.id;
        return {
          trip_id: ownedTrip.id,
          member_id: m.id || m.userId,
          user_id: isOwner ? req.user.id : null,
          name: m.name,
          email: m.email || '',
          role: m.role || 'MEMBER',
          status: 'active'
        };
      });
      await supabase.from('trip_members').insert(memberRows);
    }

    const { data: updatedTrip, error: updateError } = await supabase
      .from('trips')
      .update(updateData)
      .eq('id', ownedTrip.id)
      .select()
      .single();

    if (updateError) {
      return res.status(500).json({ success: false, message: updateError.message });
    }

    const formatted = formatTripRecord(updatedTrip, updatedMemberList);

    res.status(200).json({
      success: true,
      message: 'Trip updated successfully',
      data: formatted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Delete a trip and ALL associated data (OWNER ONLY)
 * @route   DELETE /api/trips/:id
 */
const deleteTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const ownedTrip = await findOwnedTripById(id, req.user.id);

    if (!ownedTrip) {
      const accessibleTrip = await findAccessibleTrip(id, req.user.id, req.user.email);
      if (accessibleTrip) {
        return res.status(403).json({ success: false, message: 'Only the trip owner can delete this trip' });
      }
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    const tripId = ownedTrip.id;
    const tripName = ownedTrip.name || 'Untitled Trip';

    // Count records to report deleted count
    const { count: expCount } = await supabase
      .from('expenses')
      .select('*', { count: 'exact', head: true })
      .eq('trip_id', tripId);

    const { count: itiCount } = await supabase
      .from('itineraries')
      .select('*', { count: 'exact', head: true })
      .eq('trip_id', tripId);

    // Delete child records and trip
    await supabase.from('expenses').delete().eq('trip_id', tripId);
    await supabase.from('itineraries').delete().eq('trip_id', tripId);
    await supabase.from('trip_members').delete().eq('trip_id', tripId);
    await supabase.from('trip_invitations').delete().eq('trip_id', tripId);
    const { error: deleteError } = await supabase.from('trips').delete().eq('id', tripId);

    if (deleteError) {
      return res.status(500).json({ success: false, message: deleteError.message });
    }

    res.status(200).json({
      success: true,
      message: `Trip "${tripName}" and all associated data deleted successfully`,
      data: {
        deletedTrip: tripName,
        deletedExpenses: expCount || 0,
        deletedItineraryItems: itiCount || 0
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get members for an accessible trip
 * @route   GET /api/trips/:tripId/members
 */
const getTripMembers = async (req, res) => {
  try {
    const trip = await findAccessibleTrip(req.params.tripId, req.user.id, req.user.email);
    if (!trip) return res.status(404).json({ success: false, message: 'Trip not found' });

    const { data: members, error } = await supabase
      .from('trip_members')
      .select('*')
      .eq('trip_id', trip.id)
      .order('created_at', { ascending: true });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const memberList = (members || []).map((m) => ({
      name: m.name,
      email: m.email || '',
      role: m.role ? m.role.toUpperCase() : 'MEMBER',
      status: m.status ? m.status.toUpperCase() : 'ACTIVE',
      id: m.member_id || m.id,
      memberId: m.member_id || m.id,
      userId: m.user_id || m.member_id
    }));

    res.status(200).json({
      success: true,
      data: {
        tripId: String(trip.id),
        tripName: trip.name,
        members: memberList
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update members for an owned trip (OWNER ONLY)
 * @route   PATCH /api/trips/:tripId/members
 */
const updateTripMembers = async (req, res) => {
  try {
    const trip = await findOwnedTripById(req.params.tripId, req.user.id);
    if (!trip) {
      const accessibleTrip = await findAccessibleTrip(req.params.tripId, req.user.id, req.user.email);
      if (accessibleTrip) {
        return res.status(403).json({ success: false, message: 'Only the trip owner can manage members' });
      }
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    const memberList = getMemberList(req.body.members, req.user);

    await supabase.from('trip_members').delete().eq('trip_id', trip.id);
    const memberRows = memberList.map((m) => {
      const isOwner = m.email.toLowerCase() === req.user.email.toLowerCase() || m.id === req.user.id;
      return {
        trip_id: trip.id,
        member_id: m.id || m.userId,
        user_id: isOwner ? req.user.id : null,
        name: m.name,
        email: m.email || '',
        role: m.role || 'MEMBER',
        status: 'active'
      };
    });
    await supabase.from('trip_members').insert(memberRows);

    await supabase
      .from('trips')
      .update({ number_of_travelers: memberList.length, updated_at: new Date().toISOString() })
      .eq('id', trip.id);

    const updatedTrip = await findOwnedTripById(trip.id, req.user.id);

    res.status(200).json({
      success: true,
      message: 'Trip members updated successfully',
      data: updatedTrip
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get trip budget & spending summary (accessible by owner and active members)
 * @route   GET /api/trips/:tripId/summary
 */
const getTripSummary = async (req, res) => {
  try {
    const { tripId } = req.params;
    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);

    if (!targetTrip) {
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    const { data: tripExpenses, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('trip_id', targetTrip.id);

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    let totalSpent = 0;
    const categories = {
      food: 0,
      accommodation: 0,
      transport: 0,
      activities: 0,
      shopping: 0,
      other: 0
    };

    (tripExpenses || []).forEach((exp) => {
      const amt = Number(exp.amount) || 0;
      totalSpent += amt;

      const cat = exp.category ? String(exp.category).toLowerCase() : 'other';
      if (categories[cat] !== undefined) {
        categories[cat] += amt;
      } else {
        categories.other += amt;
      }
    });

    const budget = Number(targetTrip.budget) || 0;
    const remaining = Math.max(0, budget - totalSpent);
    const percentageUsed = budget > 0 ? Number(((totalSpent / budget) * 100).toFixed(1)) : 0;

    res.status(200).json({
      success: true,
      data: {
        budget,
        totalSpent,
        remaining,
        percentageUsed,
        expenseCount: (tripExpenses || []).length,
        categories,
        categoryBreakdown: categories
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createTrip,
  getAllTrips,
  getTripById,
  updateTrip,
  deleteTrip,
  getTripSummary,
  getTripMembers,
  updateTripMembers
};
