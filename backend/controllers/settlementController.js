const supabase = require('../config/supabase');
const calculateSettlement = require('../utils/settlementCalculator');
const { findAccessibleTrip } = require('../utils/ownership');

/**
 * @desc    Get debt settlement calculations for a trip (owner & active members)
 * @route   GET /api/settlements/:tripId
 */
const getSettlement = async (req, res) => {
  try {
    const { tripId } = req.params;

    const targetTrip = await findAccessibleTrip(tripId, req.user.id, req.user.email);
    if (!targetTrip) {
      return res.status(404).json({
        success: false,
        message: 'Trip not found'
      });
    }

    const { data: tripExpenses, error } = await supabase
      .from('expenses')
      .select('*')
      .eq('trip_id', targetTrip.id);

    if (error) {
      return res.status(500).json({ success: false, message: error.message });
    }

    const formattedExpenses = (tripExpenses || []).map((exp) => ({
      ...exp,
      amount: Number(exp.amount) || 0,
      paidBy: exp.paid_by,
      paidById: exp.paid_by_id,
      participants: exp.participants || [],
      splits: exp.splits || {}
    }));

    const result = calculateSettlement(targetTrip, formattedExpenses);

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  getSettlement
};
