const supabase = require('../config/supabase');
const { findAccessibleTrip } = require('../utils/ownership');

/**
 * Format an expense record with both camelCase and snake_case properties
 * for seamless client and algorithm interoperability
 */
const formatExpenseRecord = (exp) => {
  if (!exp) return null;
  const numericAmount = Number(exp.amount) || 0;
  const splits = exp.splits || exp.split_shares || {};
  const participants = exp.participants || exp.split_between || [];

  return {
    ...exp,
    id: exp.id,
    _id: exp.id,
    tripId: exp.trip_id,
    trip_id: exp.trip_id,
    title: exp.title,
    description: exp.description || exp.title,
    amount: numericAmount,
    category: exp.category || 'other',
    paidBy: exp.paid_by,
    paid_by: exp.paid_by,
    paidById: exp.paid_by_id || exp.paid_by,
    paid_by_id: exp.paid_by_id || exp.paid_by,
    splitType: exp.split_type || 'equal',
    split_type: exp.split_type || 'equal',
    splitMethod: exp.split_method || (exp.split_type ? exp.split_type.toUpperCase() : 'EQUAL'),
    split_method: exp.split_method || (exp.split_type ? exp.split_type.toUpperCase() : 'EQUAL'),
    participants,
    splitBetween: participants,
    split_between: participants,
    splits,
    splitShares: splits,
    split_shares: splits,
    createdByUserId: exp.created_by_user_id || null,
    created_by_user_id: exp.created_by_user_id || null,
    date: exp.date,
    createdAt: exp.created_at,
    created_at: exp.created_at,
    updatedAt: exp.updated_at,
    updated_at: exp.updated_at
  };
};

/**
 * Find an expense accessible to the user (via accessible trips)
 */
const findAccessibleExpense = async (id, userId, userEmail = null) => {
  if (!id || !userId) return null;

  const { data: expense, error } = await supabase
    .from('expenses')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error || !expense) return null;

  const trip = await findAccessibleTrip(expense.trip_id, userId, userEmail);
  if (!trip) return null;

  return { expense: formatExpenseRecord(expense), trip };
};

/**
 * Helper to process and validate expense split allocations
 */
const processSplits = (amount, splitType, participants, splitsInput) => {
  const splits = {};
  const count = (Array.isArray(participants) && participants.length > 0) ? participants.length : 1;
  const parts = count > 0 ? participants : ['1'];

  if (splitsInput && typeof splitsInput === 'object' && Object.keys(splitsInput).length > 0) {
    if (Array.isArray(splitsInput)) {
      splitsInput.forEach((s) => {
        if (s && (s.userId || s.id)) {
          splits[s.userId || s.id] = Number(s.amount || s.percentage || 0);
        }
      });
    } else {
      Object.keys(splitsInput).forEach((key) => {
        splits[key] = Number(splitsInput[key]) || 0;
      });
    }

    const inputTotal = Object.values(splits).reduce((sum, value) => sum + value, 0);
    if (splitType === 'percentage' && Math.abs(inputTotal - 100) <= 0.01) {
      Object.keys(splits).forEach((key) => {
        splits[key] = Number(((amount * splits[key]) / 100).toFixed(2));
      });
    }

    const splitTotal = Object.values(splits).reduce((sum, value) => sum + value, 0);
    if (Math.abs(splitTotal - amount) > 0.05) {
      return {
        isValid: false,
        message: splitType === 'percentage'
          ? 'Percentage splits must total 100% or their calculated amounts must equal the expense amount'
          : 'Split amounts must equal the expense amount'
      };
    }

    return { isValid: true, splits };
  }

  // Default equal allocation
  const perPerson = Number((amount / count).toFixed(2));
  let allocated = 0;
  parts.forEach((userId, idx) => {
    if (idx === parts.length - 1) {
      splits[userId] = Number((amount - allocated).toFixed(2));
    } else {
      splits[userId] = perPerson;
      allocated += perPerson;
    }
  });

  return { isValid: true, splits };
};

/**
 * @desc    Create a new expense (allowed by owner and active members)
 * @route   POST /api/expenses
 */
const createExpense = async (req, res) => {
  try {
    const {
      tripId,
      description,
      title,
      amount,
      category,
      paidBy,
      paidById,
      splitType,
      splitMethod,
      participants,
      splitBetween,
      splits: splitsInput,
      splitShares,
      date
    } = req.body;

    const expDesc = (title || description || 'Expense').trim();
    const payer = String(paidBy || paidById || 'Traveler');

    if (!tripId || !amount) {
      return res.status(400).json({
        success: false,
        message: 'Please provide tripId and amount'
      });
    }

    const numericAmount = Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be greater than 0'
      });
    }

    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);
    if (!targetTrip) {
      return res.status(404).json({ success: false, message: 'Trip not found' });
    }

    const expenseDate = date || new Date().toISOString().split('T')[0];
    if (targetTrip.startDate && targetTrip.endDate && (expenseDate < targetTrip.startDate || expenseDate > targetTrip.endDate)) {
      return res.status(400).json({
        success: false,
        message: `Expense date must be between ${targetTrip.startDate} and ${targetTrip.endDate}`
      });
    }

    const memberIds = (targetTrip.members || []).map((m) => m.id || m.userId || m.name);
    const rawParts = (Array.isArray(participants) && participants.length > 0)
      ? participants
      : ((Array.isArray(splitBetween) && splitBetween.length > 0) ? splitBetween : memberIds);

    const parts = rawParts.length > 0 ? rawParts : ['1'];

    const rawType = (splitType || splitMethod || 'equal').toLowerCase();
    const type = ['equal', 'custom', 'percentage'].includes(rawType) ? rawType : 'equal';

    const inputSplits = splitsInput || splitShares;
    const splitResult = processSplits(numericAmount, type, parts, inputSplits);

    if (!splitResult.isValid) {
      return res.status(400).json({
        success: false,
        message: splitResult.message
      });
    }

    const cat = category ? String(category).trim().toLowerCase() : 'other';
    const categoryAliases = {
      food: 'food',
      accommodation: 'accommodation',
      stay: 'accommodation',
      transport: 'transport',
      activities: 'activities',
      activity: 'activities',
      shopping: 'shopping',
      other: 'other',
      others: 'other'
    };
    const validCat = categoryAliases[cat] || 'other';

    const insertPayload = {
      trip_id: targetTrip.id,
      title: expDesc,
      description: expDesc,
      amount: numericAmount,
      category: validCat,
      paid_by: payer,
      paid_by_id: String(paidById || payer),
      split_type: type,
      split_method: type.toUpperCase(),
      participants: parts,
      split_between: parts,
      splits: splitResult.splits,
      split_shares: splitResult.splits,
      date: expenseDate,
      created_by_user_id: req.user.id
    };

    const { data: newExpense, error } = await supabase
      .from('expenses')
      .insert(insertPayload)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    res.status(201).json({
      success: true,
      message: 'Expense created successfully',
      data: formatExpenseRecord(newExpense)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get expenses for a trip (allowed by owner and active members)
 * @route   GET /api/expenses/trip/:tripId
 */
const getExpensesByTrip = async (req, res) => {
  try {
    const { tripId } = req.params;
    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);
    if (!targetTrip) return res.status(404).json({ success: false, message: 'Trip not found' });

    const { data: dbExpenses, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('trip_id', targetTrip.id)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formattedExpenses = (dbExpenses || []).map(formatExpenseRecord);

    res.status(200).json({
      success: true,
      count: formattedExpenses.length,
      data: formattedExpenses
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get all expenses for current user across accessible trips
 * @route   GET /api/expenses
 */
const getAllExpenses = async (req, res) => {
  try {
    // 1. Get owned trip IDs
    const { data: ownedTrips } = await supabase
      .from('trips')
      .select('id')
      .eq('user_id', req.user.id);

    // 2. Get shared trip IDs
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

    const { data: sharedTrips } = await memberQuery;

    const allTripIds = Array.from(new Set([
      ...(ownedTrips || []).map((t) => t.id),
      ...(sharedTrips || []).map((m) => m.trip_id)
    ]));

    if (allTripIds.length === 0) {
      return res.status(200).json({ success: true, count: 0, data: [] });
    }

    const { data: expenses, error } = await supabase
      .from('expenses')
      .select('*')
      .in('trip_id', allTripIds)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formattedExpenses = (expenses || []).map(formatExpenseRecord);

    res.status(200).json({
      success: true,
      count: formattedExpenses.length,
      data: formattedExpenses
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get single expense by ID
 * @route   GET /api/expenses/:id
 */
const getExpenseById = async (req, res) => {
  try {
    const { id } = req.params;
    const found = await findAccessibleExpense(id, req.user.id, req.user.email);

    if (!found) {
      return res.status(404).json({ success: false, message: 'Expense not found' });
    }

    res.status(200).json({ success: true, data: found.expense });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update an expense (Trip owner OR expense creator only)
 * @route   PATCH /api/expenses/:id
 */
const updateExpense = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      description,
      title,
      amount,
      category,
      paidBy,
      paidById,
      splitType,
      splitMethod,
      participants,
      splitBetween,
      splits: splitsInput,
      splitShares,
      date
    } = req.body;

    const found = await findAccessibleExpense(id, req.user.id, req.user.email);
    if (!found) {
      return res.status(404).json({ success: false, message: 'Expense not found' });
    }

    const { expense: current, trip: currentTrip } = found;

    // Check permissions: Owner of trip OR Creator of expense
    const isOwner = currentTrip.user_id === req.user.id;
    const isCreator = current.created_by_user_id === req.user.id || current.createdByUserId === req.user.id;

    if (!isOwner && !isCreator) {
      return res.status(403).json({
        success: false,
        message: 'Only the expense creator or trip owner can update this expense'
      });
    }

    const newAmount = amount !== undefined ? Number(amount) : current.amount;
    if (isNaN(newAmount) || newAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0' });
    }

    const newParts = participants || splitBetween || current.participants;
    const newType = (splitType || splitMethod || current.splitType).toLowerCase();

    let splitResult = { isValid: true, splits: current.splits };
    if (
      amount !== undefined ||
      splitType !== undefined ||
      splitMethod !== undefined ||
      participants !== undefined ||
      splitBetween !== undefined ||
      splitsInput !== undefined ||
      splitShares !== undefined
    ) {
      const splitsToUse = (newType === 'equal' && !splitsInput && !splitShares)
        ? null
        : (splitsInput || splitShares || current.splits);

      splitResult = processSplits(newAmount, newType, newParts, splitsToUse);
      if (!splitResult.isValid) {
        return res.status(400).json({ success: false, message: splitResult.message });
      }
    }

    const expDesc = (title || description || current.description).trim();
    const payer = String(paidBy || paidById || current.paidBy);

    const updateData = {
      description: expDesc,
      title: expDesc,
      amount: newAmount,
      category: category !== undefined
        ? ({
          food: 'food',
          accommodation: 'accommodation',
          stay: 'accommodation',
          transport: 'transport',
          activities: 'activities',
          activity: 'activities',
          shopping: 'shopping',
          other: 'other',
          others: 'other'
        }[String(category).trim().toLowerCase()] || 'other')
        : current.category,
      paid_by: payer,
      paid_by_id: String(paidById || payer),
      split_type: newType,
      split_method: newType.toUpperCase(),
      participants: newParts,
      split_between: newParts,
      splits: splitResult.splits,
      split_shares: splitResult.splits,
      date: date !== undefined ? date : current.date,
      updated_at: new Date().toISOString()
    };

    if (currentTrip.startDate && currentTrip.endDate && (updateData.date < currentTrip.startDate || updateData.date > currentTrip.endDate)) {
      return res.status(400).json({
        success: false,
        message: `Expense date must be between ${currentTrip.startDate} and ${currentTrip.endDate}`
      });
    }

    const { data: updated, error: updateError } = await supabase
      .from('expenses')
      .update(updateData)
      .eq('id', current.id)
      .select()
      .single();

    if (updateError) {
      return res.status(500).json({ success: false, message: updateError.message });
    }

    res.status(200).json({
      success: true,
      message: 'Expense updated successfully',
      data: formatExpenseRecord(updated)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Delete an expense (Trip owner OR expense creator only)
 * @route   DELETE /api/expenses/:id
 */
const deleteExpense = async (req, res) => {
  try {
    const { id } = req.params;
    const found = await findAccessibleExpense(id, req.user.id, req.user.email);

    if (!found) {
      return res.status(404).json({ success: false, message: 'Expense not found' });
    }

    const { expense: current, trip: currentTrip } = found;

    // Check permissions: Owner of trip OR Creator of expense
    const isOwner = currentTrip.user_id === req.user.id;
    const isCreator = current.created_by_user_id === req.user.id || current.createdByUserId === req.user.id;

    if (!isOwner && !isCreator) {
      return res.status(403).json({
        success: false,
        message: 'Only the expense creator or trip owner can delete this expense'
      });
    }

    const { error: deleteError } = await supabase
      .from('expenses')
      .delete()
      .eq('id', current.id);

    if (deleteError) {
      return res.status(500).json({ success: false, message: deleteError.message });
    }

    res.status(200).json({
      success: true,
      message: 'Expense deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  createExpense,
  getAllExpenses,
  getExpensesByTrip,
  getExpenseById,
  updateExpense,
  deleteExpense
};
