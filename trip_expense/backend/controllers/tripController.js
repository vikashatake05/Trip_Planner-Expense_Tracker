const mongoose = require('mongoose');
const Trip = require('../models/Trip');
const Expense = require('../models/Expense');
const Itinerary = require('../models/Itinerary');
const TripMember = require('../models/TripMember');
const { findOwnedTrip, findOwnedTripById } = require('../utils/ownership');

const getMemberList = (members, user) => {
  const owner = {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: 'OWNER',
    status: 'ACCEPTED'
  };
  const suppliedMembers = Array.isArray(members) && members.length > 0 ? members : [];
  const normalized = suppliedMembers.map((member) => ({
    ...member,
    name: String(member.name || '').trim(),
    email: String(member.email || '').trim().toLowerCase()
  }));
  if (normalized.some((member) => !member.name || !member.email)) {
    throw new Error('Each trip member must have a name and email');
  }

  return [owner, ...normalized.filter((member) => member.email !== owner.email)];
};

const syncTripMembers = async (trip) => {
  const members = (trip.members || []).map((member) => ({
    name: member.name,
    email: member.email
  }));

  return TripMember.findOneAndUpdate(
    { tripId: trip._id },
    { $set: { tripName: trip.name, members } },
    { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
};

/**
 * @desc    Create a new trip
 * @route   POST /api/trips
 */
const createTrip = async (req, res) => {
  try {
    const { name, destination, startDate, endDate, days, numberOfDays, budget, tripType, members, numberOfTravelers, ownerId, createdBy } = req.body;

    const numDays = Number(days || numberOfDays);

    if (!name || !destination || !startDate || !endDate || !budget || !numDays) {
      return res.status(400).json({
        success: false,
        message: "Please provide name, destination, startDate, endDate, days, and budget"
      });
    }

    if (Number(budget) <= 0) {
      return res.status(400).json({
        success: false,
        message: "Budget must be greater than 0"
      });
    }

    if (numDays < 1) {
      return res.status(400).json({
        success: false,
        message: "Days must be at least 1"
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

    const newTrip = await Trip.create({
      name: name.trim(),
      user: req.user._id,
      destination: destination.trim(),
      startDate,
      endDate,
      days: numDays,
      numberOfDays: numDays,
      budget: Number(budget),
      numberOfTravelers: Number(numberOfTravelers) || memberList.length,
      tripType: type,
      ownerId: String(req.user._id),
      createdBy: req.user.name,
      members: memberList
    });

    try {
      await syncTripMembers(newTrip);
    } catch (memberError) {
      await Trip.findByIdAndDelete(newTrip._id);
      throw memberError;
    }

    res.status(201).json({
      success: true,
      message: "Trip created successfully",
      data: newTrip
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all trips
 * @route   GET /api/trips
 */
const getAllTrips = async (req, res) => {
  try {
    const dbTrips = await Trip.find({ user: req.user._id }).sort({ createdAt: -1 });
    res.status(200).json({
      success: true,
      count: dbTrips.length,
      data: dbTrips
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get single trip by ID
 * @route   GET /api/trips/:id
 */
const getTripById = async (req, res) => {
  try {
    const { id } = req.params;
    const trip = await findOwnedTripById(id, req.user._id);

    if (!trip) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }

    res.status(200).json({ success: true, data: trip });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update a trip
 * @route   PATCH /api/trips/:id
 */
const updateTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, destination, startDate, endDate, days, numberOfDays, budget, tripType, members } = req.body;

    if (budget !== undefined && Number(budget) <= 0) {
      return res.status(400).json({ success: false, message: "Budget must be greater than 0" });
    }

    const updateData = {};
    if (name !== undefined) updateData.name = name.trim();
    if (destination !== undefined) updateData.destination = destination.trim();
    if (startDate !== undefined) updateData.startDate = startDate;
    if (endDate !== undefined) updateData.endDate = endDate;
    if (days !== undefined || numberOfDays !== undefined) {
      updateData.days = Number(days || numberOfDays);
      updateData.numberOfDays = updateData.days;
    }
    if (budget !== undefined) updateData.budget = Number(budget);
    if (tripType !== undefined) updateData.tripType = String(tripType).toLowerCase();
    if (members !== undefined) {
      updateData.members = getMemberList(members, req.user);
      updateData.numberOfTravelers = updateData.members.length;
    }
    if (req.body.numberOfTravelers !== undefined) {
      updateData.numberOfTravelers = Number(req.body.numberOfTravelers);
    }

    const ownedTrip = await findOwnedTripById(id, req.user._id);
    const updated = ownedTrip
      ? await Trip.findByIdAndUpdate(ownedTrip._id, updateData, { returnDocument: 'after', runValidators: true })
      : null;

    if (!updated) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }

    await syncTripMembers(updated);

    res.status(200).json({
      success: true,
      message: "Trip updated successfully",
      data: updated
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Delete a trip and ALL associated data (cascade delete)
 * @route   DELETE /api/trips/:id
 * @details Deletes expenses, itinerary items, and the trip itself.
 *          Uses a MongoDB transaction for atomicity when available,
 *          with a sequential fallback for standalone environments.
 */
const deleteTrip = async (req, res) => {
  try {
    const { id } = req.params;
    const ownedTrip = await findOwnedTripById(id, req.user._id);

    if (!ownedTrip) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }

    const tripId = String(ownedTrip.id || ownedTrip._id);
    const tripName = ownedTrip.name || 'Untitled Trip';
    let deletedExpenses = 0;
    let deletedItineraryItems = 0;

    // Attempt transactional (atomic) cascade delete
    let usedTransaction = false;
    const session = await mongoose.startSession();
    try {
      session.startTransaction();

      const expResult = await Expense.deleteMany({ tripId }, { session });
      deletedExpenses = expResult.deletedCount || 0;

      const itiResult = await Itinerary.deleteMany({ tripId }, { session });
      deletedItineraryItems = itiResult.deletedCount || 0;

      await TripMember.deleteOne({ tripId: ownedTrip._id }, { session });

      await Trip.findByIdAndDelete(ownedTrip._id, { session });

      await session.commitTransaction();
      usedTransaction = true;
    } catch (txError) {
      // Abort the transaction if it was started
      try { await session.abortTransaction(); } catch (_) { /* already aborted */ }

      // Fallback: sequential delete for standalone mongod (no replica set)
      if (txError.codeName === 'IllegalOperation' || txError.message?.includes('transaction')) {
        const expResult = await Expense.deleteMany({ tripId });
        deletedExpenses = expResult.deletedCount || 0;

        const itiResult = await Itinerary.deleteMany({ tripId });
        deletedItineraryItems = itiResult.deletedCount || 0;

        await TripMember.deleteOne({ tripId: ownedTrip._id });

        await Trip.findByIdAndDelete(ownedTrip._id);
      } else {
        throw txError;
      }
    } finally {
      session.endSession();
    }

    res.status(200).json({
      success: true,
      message: `Trip "${tripName}" and all associated data deleted successfully`,
      data: {
        deletedTrip: tripName,
        deletedExpenses,
        deletedItineraryItems
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get name/email members for an owned trip
 * @route   GET /api/trips/:tripId/members
 */
const getTripMembers = async (req, res) => {
  try {
    const trip = await findOwnedTripById(req.params.tripId, req.user._id);
    if (!trip) return res.status(404).json({ success: false, message: 'Trip not found' });

    let tripMember = await TripMember.findOne({ tripId: trip._id }).select('tripId tripName members');
    if (!tripMember) tripMember = await syncTripMembers(trip);

    res.status(200).json({
      success: true,
      data: {
        tripId: String(trip._id),
        tripName: trip.name,
        members: tripMember.members.map(({ name, email }) => ({ name, email }))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update members for an owned trip
 * @route   PATCH /api/trips/:tripId/members
 */
const updateTripMembers = async (req, res) => {
  try {
    const trip = await findOwnedTripById(req.params.tripId, req.user._id);
    if (!trip) return res.status(404).json({ success: false, message: 'Trip not found' });

    const members = getMemberList(req.body.members, req.user);
    const updated = await Trip.findByIdAndUpdate(
      trip._id,
      { members, numberOfTravelers: members.length },
      { returnDocument: 'after', runValidators: true }
    );
    await syncTripMembers(updated);

    res.status(200).json({ success: true, message: 'Trip members updated successfully', data: updated });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get trip budget & spending summary
 * @route   GET /api/trips/:tripId/summary
 */
const getTripSummary = async (req, res) => {
  try {
    const { tripId } = req.params;

    const targetTrip = await findOwnedTrip(tripId, req.user._id);

    if (!targetTrip) {
      return res.status(404).json({ success: false, message: "Trip not found" });
    }

    const tripExpenses = await Expense.find({ tripId: String(targetTrip.id || targetTrip._id || tripId) });

    let totalSpent = 0;
    const categories = {
      food: 0,
      accommodation: 0,
      transport: 0,
      activities: 0,
      shopping: 0,
      other: 0
    };

    tripExpenses.forEach((exp) => {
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
        expenseCount: tripExpenses.length,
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
