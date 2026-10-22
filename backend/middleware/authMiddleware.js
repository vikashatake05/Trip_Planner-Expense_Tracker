const supabase = require('../config/supabase');

const authMiddleware = async (req, res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }

  const token = header.slice(7).trim();
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }

    const supabaseUser = data.user;
    const name = supabaseUser.user_metadata?.name || supabaseUser.email?.split('@')[0] || 'TripLedger User';
    const email = (supabaseUser.email || '').toLowerCase();

    let profile = null;
    const { data: upsertedProfile, error: profileError } = await supabase
      .from('profiles')
      .upsert(
        {
          id: supabaseUser.id,
          name,
          email,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'id' }
      )
      .select()
      .single();

    if (profileError) {
      console.error('Error syncing profile to Supabase:', profileError.message);
      profile = { id: supabaseUser.id, name, email };
    } else {
      profile = upsertedProfile;
    }

    req.user = {
      id: profile.id,
      _id: profile.id,
      name: profile.name,
      email: profile.email
    };
    req.supabaseUser = supabaseUser;

    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
};

module.exports = authMiddleware;
