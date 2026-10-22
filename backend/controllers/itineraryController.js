const supabase = require('../config/supabase');
const { findAccessibleTrip, findOwnedTrip } = require('../utils/ownership');

/**
 * Format an itinerary item for client compatibility
 */
const formatItineraryRecord = (item) => {
  if (!item) return null;
  return {
    ...item,
    id: item.id,
    _id: item.id,
    tripId: item.trip_id,
    trip_id: item.trip_id,
    date: item.date,
    title: item.title,
    startTime: item.start_time || '',
    start_time: item.start_time || '',
    endTime: item.end_time || '',
    end_time: item.end_time || '',
    location: item.location || '',
    estimatedCost: Number(item.estimated_cost) || 0,
    estimated_cost: Number(item.estimated_cost) || 0,
    notes: item.notes || '',
    createdAt: item.created_at,
    created_at: item.created_at,
    updatedAt: item.updated_at,
    updated_at: item.updated_at
  };
};

/**
 * Helper to find an itinerary item and verify trip access
 */
const findAccessibleItem = async (id, userId, userEmail = null) => {
  if (!id || !userId) return null;

  const { data: item, error } = await supabase
    .from('itineraries')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error || !item) return null;

  const trip = await findAccessibleTrip(item.trip_id, userId, userEmail);
  if (!trip) return null;

  return { item: formatItineraryRecord(item), trip };
};

/**
 * @desc    Add an activity to itinerary (owner and active members)
 * @route   POST /api/itinerary
 */
const createItineraryItem = async (req, res) => {
  try {
    const { tripId, date, title, startTime, endTime, location, estimatedCost, notes } = req.body;

    if (!tripId || !date || !title) {
      return res.status(400).json({
        success: false,
        message: 'Please provide tripId, date, and title'
      });
    }

    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);
    if (!targetTrip) {
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    if (targetTrip.startDate && targetTrip.endDate && (date < targetTrip.startDate || date > targetTrip.endDate)) {
      return res.status(400).json({
        success: false,
        message: `Activity date must be between ${targetTrip.startDate} and ${targetTrip.endDate}`
      });
    }

    const { data: newItem, error } = await supabase
      .from('itineraries')
      .insert({
        trip_id: targetTrip.id,
        date,
        title: title.trim(),
        start_time: startTime || '',
        end_time: endTime || '',
        location: location ? location.trim() : '',
        estimated_cost: Number(estimatedCost) || 0,
        notes: notes ? notes.trim() : ''
      })
      .select()
      .single();

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    res.status(201).json({
      success: true,
      message: 'Itinerary item created successfully',
      data: formatItineraryRecord(newItem)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get itinerary items for a trip (owner and active members)
 * @route   GET /api/itinerary/trip/:tripId
 */
const getItineraryByTrip = async (req, res) => {
  try {
    const { tripId } = req.params;
    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);
    if (!targetTrip) return res.status(404).json({ success: false, message: 'Trip not found' });

    const { data: items, error } = await supabase
      .from('itineraries')
      .select('*')
      .eq('trip_id', targetTrip.id)
      .order('date', { ascending: true })
      .order('start_time', { ascending: true });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formatted = (items || []).map(formatItineraryRecord);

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
 * @desc    Get one itinerary item
 * @route   GET /api/itinerary/:id
 */
const getItineraryItemById = async (req, res) => {
  try {
    const { id } = req.params;
    const found = await findAccessibleItem(id, req.user.id, req.user.email);

    if (!found) {
      return res.status(404).json({ success: false, message: 'Itinerary item not found' });
    }

    res.status(200).json({ success: true, data: found.item });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update an itinerary item (Trip Owner ONLY)
 * @route   PATCH /api/itinerary/:id
 */
const updateItineraryItem = async (req, res) => {
  try {
    const { id } = req.params;
    const { date, title, startTime, endTime, location, estimatedCost, notes } = req.body;

    const found = await findAccessibleItem(id, req.user.id, req.user.email);
    if (!found) {
      return res.status(404).json({ success: false, message: 'Itinerary item not found' });
    }

    const { item: current, trip: currentTrip } = found;

    // Only owner can update itinerary item
    if (currentTrip.user_id !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Only the trip owner can update itinerary activities'
      });
    }

    if (date && currentTrip.startDate && currentTrip.endDate && (date < currentTrip.startDate || date > currentTrip.endDate)) {
      return res.status(400).json({
        success: false,
        message: `Activity date must be between ${currentTrip.startDate} and ${currentTrip.endDate}`
      });
    }

    const updateData = {};
    if (date !== undefined) updateData.date = date;
    if (title !== undefined) updateData.title = title.trim();
    if (startTime !== undefined) updateData.start_time = startTime;
    if (endTime !== undefined) updateData.end_time = endTime;
    if (location !== undefined) updateData.location = location.trim();
    if (estimatedCost !== undefined) updateData.estimated_cost = Number(estimatedCost);
    if (notes !== undefined) updateData.notes = notes.trim();
    updateData.updated_at = new Date().toISOString();

    const { data: updated, error: updateError } = await supabase
      .from('itineraries')
      .update(updateData)
      .eq('id', current.id)
      .select()
      .single();

    if (updateError) {
      return res.status(500).json({ success: false, message: updateError.message });
    }

    res.status(200).json({
      success: true,
      message: 'Itinerary item updated successfully',
      data: formatItineraryRecord(updated)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Delete an itinerary item (Trip Owner ONLY)
 * @route   DELETE /api/itinerary/:id
 */
const deleteItineraryItem = async (req, res) => {
  try {
    const { id } = req.params;
    const found = await findAccessibleItem(id, req.user.id, req.user.email);

    if (!found) {
      return res.status(404).json({ success: false, message: 'Itinerary item not found' });
    }

    const { item: current, trip: currentTrip } = found;

    if (currentTrip.user_id !== req.user.id) {
      return res.status(403).json({
        success: false,
        message: 'Only the trip owner can delete itinerary activities'
      });
    }

    const { error: deleteError } = await supabase
      .from('itineraries')
      .delete()
      .eq('id', current.id);

    if (deleteError) {
      return res.status(500).json({ success: false, message: deleteError.message });
    }

    res.status(200).json({
      success: true,
      message: 'Itinerary item deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createItineraryItem,
  getItineraryByTrip,
  getItineraryItemById,
  updateItineraryItem,
  deleteItineraryItem
};
