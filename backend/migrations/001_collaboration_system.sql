-- ==============================================================================
-- TripLedger Phase 4.1: Multi-User Collaboration & Invitations Migration
-- ==============================================================================

-- 1. Extend trip_members table with native ADD COLUMN IF NOT EXISTS
ALTER TABLE public.trip_members 
ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.trip_members 
ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';

-- Add check constraint on status
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_trip_members_status'
  ) THEN
    ALTER TABLE public.trip_members 
    ADD CONSTRAINT chk_trip_members_status 
    CHECK (status IN ('active', 'pending', 'removed'));
  END IF;
END $$;

-- Link existing trip owners in trip_members
UPDATE public.trip_members tm
SET user_id = t.user_id,
    status = 'active'
FROM public.trips t
WHERE tm.trip_id = t.id 
  AND (tm.user_id IS NULL)
  AND (upper(tm.role) = 'OWNER');

-- Prevent multiple active membership records for the same (trip_id, user_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_members_unique_active_user 
ON public.trip_members (trip_id, user_id) 
WHERE user_id IS NOT NULL AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_trip_members_user_id ON public.trip_members (user_id);
CREATE INDEX IF NOT EXISTS idx_trip_members_status ON public.trip_members (status);


-- 2. Extend expenses table
ALTER TABLE public.expenses 
ADD COLUMN IF NOT EXISTS created_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Backfill existing expenses
UPDATE public.expenses e
SET created_by_user_id = t.user_id
FROM public.trips t
WHERE e.trip_id = t.id AND e.created_by_user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_created_by_user_id ON public.expenses (created_by_user_id);


-- 3. Create trip_invitations table
CREATE TABLE IF NOT EXISTS public.trip_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  invited_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  invitee_email TEXT NOT NULL,
  invitee_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'revoked', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trip_invitations_trip_id ON public.trip_invitations (trip_id);
CREATE INDEX IF NOT EXISTS idx_trip_invitations_invited_by ON public.trip_invitations (invited_by);
CREATE INDEX IF NOT EXISTS idx_trip_invitations_invitee_user_id ON public.trip_invitations (invitee_user_id);
CREATE INDEX IF NOT EXISTS idx_trip_invitations_invitee_email ON public.trip_invitations (lower(invitee_email));
CREATE INDEX IF NOT EXISTS idx_trip_invitations_status ON public.trip_invitations (status);

-- Prevent duplicate pending invitations for the same trip and email
CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_invitations_unique_pending 
ON public.trip_invitations (trip_id, lower(invitee_email)) 
WHERE status = 'pending';


-- 4. Create notifications table
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trip_id UUID REFERENCES public.trips(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications (user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_trip_id ON public.notifications (trip_id);


-- 5. Helper functions for RLS to prevent recursion
CREATE OR REPLACE FUNCTION public.is_trip_member(p_trip_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.trip_members
    WHERE trip_id = p_trip_id AND user_id = p_user_id AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_trip_owner(p_trip_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.trips
    WHERE id = p_trip_id AND user_id = p_user_id
  );
$$;


-- 6. Enable Row Level Security (RLS) on all tables
ALTER TABLE public.trip_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itineraries ENABLE ROW LEVEL SECURITY;


-- 7. RLS Policies

-- Notifications RLS
DROP POLICY IF EXISTS "Users can view their own notifications" ON public.notifications;
CREATE POLICY "Users can view their own notifications"
ON public.notifications FOR SELECT
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can update their own notifications" ON public.notifications;
CREATE POLICY "Users can update their own notifications"
ON public.notifications FOR UPDATE
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "System can insert notifications" ON public.notifications;
CREATE POLICY "System can insert notifications"
ON public.notifications FOR INSERT
TO authenticated
WITH CHECK (true);

-- Trip Invitations RLS
DROP POLICY IF EXISTS "Users can view invitations they sent or received" ON public.trip_invitations;
CREATE POLICY "Users can view invitations they sent or received"
ON public.trip_invitations FOR SELECT
TO authenticated
USING (
  invited_by = auth.uid() 
  OR invitee_user_id = auth.uid() 
  OR lower(invitee_email) = lower(COALESCE(auth.jwt()->>'email', ''))
);

DROP POLICY IF EXISTS "Trip owners can create invitations" ON public.trip_invitations;
CREATE POLICY "Trip owners can create invitations"
ON public.trip_invitations FOR INSERT
TO authenticated
WITH CHECK (
  invited_by = auth.uid() AND public.is_trip_owner(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Owners and recipients can update invitations" ON public.trip_invitations;
CREATE POLICY "Owners and recipients can update invitations"
ON public.trip_invitations FOR UPDATE
TO authenticated
USING (
  invited_by = auth.uid() 
  OR invitee_user_id = auth.uid() 
  OR lower(invitee_email) = lower(COALESCE(auth.jwt()->>'email', ''))
);

-- Trip Members RLS
DROP POLICY IF EXISTS "Members can view members of trips they belong to" ON public.trip_members;
CREATE POLICY "Members can view members of trips they belong to"
ON public.trip_members FOR SELECT
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid()) OR public.is_trip_member(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Trip owners can manage trip members" ON public.trip_members;
CREATE POLICY "Trip owners can manage trip members"
ON public.trip_members FOR ALL
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid())
);

-- Trips RLS
DROP POLICY IF EXISTS "Users can view trips they own or belong to" ON public.trips;
CREATE POLICY "Users can view trips they own or belong to"
ON public.trips FOR SELECT
TO authenticated
USING (
  user_id = auth.uid() OR public.is_trip_member(id, auth.uid())
);

DROP POLICY IF EXISTS "Trip owners can update trips" ON public.trips;
CREATE POLICY "Trip owners can update trips"
ON public.trips FOR UPDATE
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Trip owners can delete trips" ON public.trips;
CREATE POLICY "Trip owners can delete trips"
ON public.trips FOR DELETE
TO authenticated
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can create trips" ON public.trips;
CREATE POLICY "Users can create trips"
ON public.trips FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid());

-- Expenses RLS
DROP POLICY IF EXISTS "Trip participants can view expenses" ON public.expenses;
CREATE POLICY "Trip participants can view expenses"
ON public.expenses FOR SELECT
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid()) OR public.is_trip_member(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Trip participants can create expenses" ON public.expenses;
CREATE POLICY "Trip participants can create expenses"
ON public.expenses FOR INSERT
TO authenticated
WITH CHECK (
  public.is_trip_owner(trip_id, auth.uid()) OR public.is_trip_member(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Owner or creator can update expenses" ON public.expenses;
CREATE POLICY "Owner or creator can update expenses"
ON public.expenses FOR UPDATE
TO authenticated
USING (
  created_by_user_id = auth.uid() OR public.is_trip_owner(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Owner or creator can delete expenses" ON public.expenses;
CREATE POLICY "Owner or creator can delete expenses"
ON public.expenses FOR DELETE
TO authenticated
USING (
  created_by_user_id = auth.uid() OR public.is_trip_owner(trip_id, auth.uid())
);

-- Itineraries RLS
DROP POLICY IF EXISTS "Trip participants can view itineraries" ON public.itineraries;
CREATE POLICY "Trip participants can view itineraries"
ON public.itineraries FOR SELECT
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid()) OR public.is_trip_member(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Trip participants can create itineraries" ON public.itineraries;
CREATE POLICY "Trip participants can create itineraries"
ON public.itineraries FOR INSERT
TO authenticated
WITH CHECK (
  public.is_trip_owner(trip_id, auth.uid()) OR public.is_trip_member(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Trip owners can update itineraries" ON public.itineraries;
CREATE POLICY "Trip owners can update itineraries"
ON public.itineraries FOR UPDATE
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid())
);

DROP POLICY IF EXISTS "Trip owners can delete itineraries" ON public.itineraries;
CREATE POLICY "Trip owners can delete itineraries"
ON public.itineraries FOR DELETE
TO authenticated
USING (
  public.is_trip_owner(trip_id, auth.uid())
);


-- 8. Atomic Invitation Acceptance Stored Procedure
CREATE OR REPLACE FUNCTION public.accept_trip_invitation(
  p_invitation_id UUID,
  p_user_id UUID,
  p_user_name TEXT,
  p_user_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv RECORD;
  v_trip RECORD;
  v_member RECORD;
  v_new_member_id TEXT;
  v_resolved_member_id TEXT;
BEGIN
  -- 1. Lock and retrieve invitation row
  SELECT * INTO v_inv
  FROM trip_invitations
  WHERE id = p_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Invitation not found');
  END IF;

  -- 2. Validate intended recipient
  IF v_inv.invitee_user_id IS NOT NULL AND v_inv.invitee_user_id != p_user_id THEN
    RETURN jsonb_build_object('success', false, 'message', 'This invitation was addressed to another user account');
  END IF;

  IF lower(v_inv.invitee_email) != lower(p_user_email) THEN
    RETURN jsonb_build_object('success', false, 'message', 'This invitation email does not match your account email');
  END IF;

  -- 3. Check status
  IF v_inv.status != 'pending' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Invitation is already ' || v_inv.status);
  END IF;

  -- 4. Check expiry
  IF v_inv.expires_at < now() THEN
    UPDATE trip_invitations
    SET status = 'expired', updated_at = now()
    WHERE id = p_invitation_id;
    RETURN jsonb_build_object('success', false, 'message', 'Invitation has expired');
  END IF;

  -- 5. Lock and verify associated trip
  SELECT * INTO v_trip
  FROM trips
  WHERE id = v_inv.trip_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'The referenced trip no longer exists');
  END IF;

  -- 6. Check if user already has an active membership record
  SELECT * INTO v_member
  FROM trip_members
  WHERE trip_id = v_inv.trip_id
    AND (user_id = p_user_id OR (lower(email) = lower(p_user_email) AND status = 'active'))
  LIMIT 1
  FOR UPDATE;

  IF FOUND AND v_member.status = 'active' THEN
    UPDATE trip_members
    SET user_id = COALESCE(user_id, p_user_id),
        name = COALESCE(NULLIF(p_user_name, ''), name),
        email = lower(p_user_email)
    WHERE id = v_member.id;

    UPDATE trip_invitations
    SET status = 'accepted',
        responded_at = now(),
        invitee_user_id = p_user_id,
        updated_at = now()
    WHERE id = p_invitation_id;

    RETURN jsonb_build_object(
      'success', true,
      'trip_id', v_inv.trip_id,
      'member_id', v_member.member_id,
      'message', 'Already an active member; invitation status updated'
    );
  END IF;

  -- Check if a member row exists matching email
  SELECT * INTO v_member
  FROM trip_members
  WHERE trip_id = v_inv.trip_id
    AND lower(email) = lower(p_user_email)
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    UPDATE trip_members
    SET user_id = p_user_id,
        name = COALESCE(NULLIF(p_user_name, ''), name),
        status = 'active',
        role = 'member'
    WHERE id = v_member.id;
    v_resolved_member_id := v_member.member_id;
  ELSE
    v_new_member_id := 'usr_' || replace(p_user_id::text, '-', '');
    INSERT INTO trip_members (trip_id, member_id, user_id, name, email, role, status)
    VALUES (
      v_inv.trip_id,
      v_new_member_id,
      p_user_id,
      COALESCE(NULLIF(p_user_name, ''), split_part(p_user_email, '@', 1)),
      lower(p_user_email),
      'member',
      'active'
    );
    v_resolved_member_id := v_new_member_id;
  END IF;

  -- 7. Mark invitation accepted
  UPDATE trip_invitations
  SET status = 'accepted',
      responded_at = now(),
      invitee_user_id = p_user_id,
      updated_at = now()
  WHERE id = p_invitation_id;

  -- 8. Increment traveler count on trip
  UPDATE trips
  SET number_of_travelers = (
    SELECT COUNT(*) FROM trip_members WHERE trip_id = v_inv.trip_id AND status = 'active'
  ),
  updated_at = now()
  WHERE id = v_inv.trip_id;

  -- 9. Create notification for trip owner
  INSERT INTO notifications (user_id, trip_id, type, title, message, is_read, created_at)
  VALUES (
    v_inv.invited_by,
    v_inv.trip_id,
    'INVITATION_ACCEPTED',
    'Invitation Accepted',
    COALESCE(NULLIF(p_user_name, ''), p_user_email) || ' accepted your invitation to join ' || v_trip.name,
    false,
    now()
  );

  RETURN jsonb_build_object(
    'success', true,
    'trip_id', v_inv.trip_id,
    'member_id', v_resolved_member_id,
    'message', 'Invitation accepted successfully'
  );
END;
$$;

-- 9. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
