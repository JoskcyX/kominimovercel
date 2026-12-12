-- ═══════════════════════════════════════════════════════════════════════════════════════════
-- 0008 · Payments (Paystack): Pro subscriptions + paid courses
--
-- Rules this migration enforces IN THE DATABASE (not in app code):
--   • A signed-in user can only START a payment (a pending row). They can never mark one paid,
--     grant themselves Pro, or enrol themselves in a paid course — every one of those goes through
--     settle_payment(), which refuses to run outside the trusted "payment" context.
--   • Course prices come from the courses table, never from the browser.
--   • settle_payment() is idempotent: Paystack retries webhooks and the buyer's return page also
--     verifies, so the same payment is routinely settled twice. The second call changes nothing
--     (in particular it does not credit a referral twice or double-enrol).
--   • Amount and currency are checked against what was expected before anything is granted.
-- Money records keep their history if an account is deleted (FKs SET NULL, no card data is stored).
-- ═══════════════════════════════════════════════════════════════════════════════════════════
CREATE TABLE public.payments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference              text NOT NULL UNIQUE CHECK (reference ~ '^[A-Za-z0-9.=-]{8,100}$'),
  user_id                uuid REFERENCES public.profiles(id) ON DELETE SET NULL,   -- the payer
  kind                   text NOT NULL CHECK (kind IN ('pro','course')),
  course_id              uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  tutor_id               uuid REFERENCES public.profiles(id) ON DELETE SET NULL,   -- course owner (for future payouts)
  amount_cents           integer NOT NULL CHECK (amount_cents > 0),                -- expected (kobo for NGN)
  currency               text NOT NULL CHECK (currency IN ('NGN','USD')),
  status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
  paystack_customer_code text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  paid_at                timestamptz
);
CREATE INDEX payments_user_idx   ON public.payments (user_id, created_at DESC);
CREATE INDEX payments_course_idx ON public.payments (course_id) WHERE course_id IS NOT NULL;

-- One row per Paystack customer who subscribed to Pro. tutor_id is filled when the first payment
-- settles; subscription_code arrives from the subscription.create webhook (either can come first).
CREATE TABLE public.pro_subscriptions (
  customer_code     text PRIMARY KEY,
  tutor_id          uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  subscription_code text,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ending','cancelled')),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pro_subscriptions_tutor_idx ON public.pro_subscriptions (tutor_id) WHERE tutor_id IS NOT NULL;
CREATE INDEX pro_subscriptions_code_idx  ON public.pro_subscriptions (subscription_code) WHERE subscription_code IS NOT NULL;

ALTER TABLE public.payments          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pro_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own payments" ON public.payments FOR SELECT TO app_runtime
  USING (user_id = app.uid() OR tutor_id = app.uid() OR app.is_admin());
CREATE POLICY "read own subscription" ON public.pro_subscriptions FOR SELECT TO app_runtime
  USING (tutor_id = app.uid() OR app.is_admin());
GRANT SELECT ON public.payments, public.pro_subscriptions TO app_runtime;   -- read-only: no INSERT/UPDATE/DELETE

-- ───────────────────────────────────────────────────────────────────────────────────────────
-- Start a payment. Runs as the buyer. Returns what Paystack should charge.
-- For a course the amount/currency/owner are read from the database and the caller's values ignored.
-- ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.begin_payment(_reference text, _kind text, _course_id uuid,
                                                _pro_cents integer, _pro_currency text)
RETURNS TABLE (amount_cents integer, currency text, title text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE _uid uuid := app.uid(); _plan text; _c public.courses%ROWTYPE;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;

  IF _kind = 'pro' THEN
    SELECT plan INTO _plan FROM public.profiles WHERE id = _uid;
    IF _plan = 'pro' THEN RAISE EXCEPTION 'already_pro'; END IF;
    IF _pro_cents IS NULL OR _pro_cents <= 0 OR _pro_currency NOT IN ('NGN','USD') THEN RAISE EXCEPTION 'invalid_amount'; END IF;
    INSERT INTO public.payments (reference, user_id, kind, amount_cents, currency)
    VALUES (_reference, _uid, 'pro', _pro_cents, _pro_currency);
    RETURN QUERY SELECT _pro_cents, _pro_currency, 'Kominimo Pro'::text;

  ELSIF _kind = 'course' THEN
    SELECT * INTO _c FROM public.courses WHERE id = _course_id AND is_published;
    IF NOT FOUND THEN RAISE EXCEPTION 'course_not_found'; END IF;
    IF _c.price_cents <= 0 THEN RAISE EXCEPTION 'payment_not_required'; END IF;
    IF _c.tutor_id = _uid THEN RAISE EXCEPTION 'own_course'; END IF;
    IF _c.currency NOT IN ('NGN','USD') THEN RAISE EXCEPTION 'currency_unsupported'; END IF;
    IF EXISTS (SELECT 1 FROM public.enrollments e WHERE e.course_id = _c.id AND e.student_id = _uid
               AND e.status IN ('free','paid')) THEN RAISE EXCEPTION 'already_enrolled'; END IF;
    INSERT INTO public.payments (reference, user_id, kind, course_id, tutor_id, amount_cents, currency)
    VALUES (_reference, _uid, 'course', _c.id, _c.tutor_id, _c.price_cents, _c.currency);
    RETURN QUERY SELECT _c.price_cents, _c.currency, _c.title;

  ELSE
    RAISE EXCEPTION 'invalid_kind';
  END IF;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────────────────
-- Settle a payment Paystack has CONFIRMED (the server re-verifies with Paystack first).
-- Payment context only. Safe to call any number of times for the same reference.
-- Returns: activated | enrolled | renewed | duplicate | amount_mismatch | orphan | unknown
-- ───────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.settle_payment(_reference text, _paid_cents integer, _currency text,
                                                 _customer_code text, _is_pro_plan boolean,
                                                 _pro_cents integer, _pro_currency text,
                                                 _pro_member_limit integer, _referral_split numeric)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE p public.payments%ROWTYPE; _tutor uuid; _renewal boolean := false; _new_id uuid;
BEGIN
  IF app.system_context() <> 'payment' THEN RAISE EXCEPTION 'forbidden'; END IF;
  -- A missing/zero amount must never compare as "enough" (NULL < x is NULL, not true).
  IF _paid_cents IS NULL OR _paid_cents <= 0 OR _currency IS NULL THEN RETURN 'amount_mismatch'; END IF;

  SELECT * INTO p FROM public.payments WHERE reference = _reference FOR UPDATE;

  IF FOUND THEN
    IF p.status = 'success' THEN RETURN 'duplicate'; END IF;
    IF _currency IS DISTINCT FROM p.currency OR _paid_cents < p.amount_cents THEN
      UPDATE public.payments SET status = 'failed' WHERE id = p.id;
      INSERT INTO public.subscription_events (tutor_id, event, amount_cents, currency, meta)
      VALUES (p.user_id, 'payment_amount_mismatch', _paid_cents, coalesce(_currency, ''),
              jsonb_build_object('reference', _reference, 'expected_cents', p.amount_cents, 'expected_currency', p.currency));
      RETURN 'amount_mismatch';
    END IF;
    UPDATE public.payments SET status = 'success', paid_at = now(),
           paystack_customer_code = coalesce(_customer_code, paystack_customer_code)
     WHERE id = p.id;

  ELSE
    -- No row we created → only valid as an automatic monthly renewal of a known Pro subscriber.
    IF NOT coalesce(_is_pro_plan, false) OR _customer_code IS NULL THEN RETURN 'unknown'; END IF;
    SELECT tutor_id INTO _tutor FROM public.pro_subscriptions
     WHERE customer_code = _customer_code AND tutor_id IS NOT NULL;
    IF _tutor IS NULL THEN RETURN 'unknown'; END IF;
    IF _currency IS DISTINCT FROM _pro_currency OR _paid_cents < _pro_cents THEN RETURN 'amount_mismatch'; END IF;
    INSERT INTO public.payments (reference, user_id, kind, amount_cents, currency, status, paystack_customer_code, paid_at)
    VALUES (_reference, _tutor, 'pro', _paid_cents, _currency, 'success', _customer_code, now())
    ON CONFLICT (reference) DO NOTHING
    RETURNING id INTO _new_id;
    IF _new_id IS NULL THEN RETURN 'duplicate'; END IF;   -- a concurrent delivery got there first
    SELECT * INTO p FROM public.payments WHERE id = _new_id;
    _renewal := true;
  END IF;

  IF p.user_id IS NULL OR (p.kind = 'course' AND p.course_id IS NULL) THEN
    RETURN 'orphan';   -- paid, but the buyer or course was deleted meanwhile: recorded for manual refund
  END IF;

  IF p.kind = 'pro' THEN
    IF _customer_code IS NOT NULL THEN
      INSERT INTO public.pro_subscriptions (customer_code, tutor_id, status)
      VALUES (_customer_code, p.user_id, 'active')
      ON CONFLICT (customer_code) DO UPDATE SET tutor_id = excluded.tutor_id, status = 'active', updated_at = now();
    END IF;
    PERFORM public.activate_tutor_pro(p.user_id, _paid_cents, _currency, _referral_split, _pro_member_limit);
    RETURN CASE WHEN _renewal THEN 'renewed' ELSE 'activated' END;
  END IF;

  INSERT INTO public.enrollments (course_id, student_id, status)
  VALUES (p.course_id, p.user_id, 'paid')
  ON CONFLICT (course_id, student_id) DO UPDATE SET status = 'paid';
  INSERT INTO public.subscription_events (tutor_id, event, amount_cents, currency, meta)
  VALUES (p.tutor_id, 'course_sale', _paid_cents, _currency, jsonb_build_object('course', p.course_id, 'reference', _reference));
  RETURN 'enrolled';
END $$;

-- subscription.create webhook: remember which Paystack subscription belongs to which customer.
CREATE OR REPLACE FUNCTION public.link_pro_subscription(_customer_code text, _subscription_code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app.system_context() <> 'payment' THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF _customer_code IS NULL OR _subscription_code IS NULL THEN RETURN; END IF;
  INSERT INTO public.pro_subscriptions (customer_code, subscription_code) VALUES (_customer_code, _subscription_code)
  ON CONFLICT (customer_code) DO UPDATE SET subscription_code = excluded.subscription_code, updated_at = now();
END $$;

-- subscription.not_renew (_final = false): keep Pro until the paid period ends, just mark it ending.
-- subscription.disable   (_final = true):  the subscription is over → back to the free plan.
CREATE OR REPLACE FUNCTION public.end_pro_subscription(_subscription_code text, _customer_code text,
                                                       _final boolean, _free_member_limit integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s public.pro_subscriptions%ROWTYPE;
BEGIN
  IF app.system_context() <> 'payment' THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT * INTO s FROM public.pro_subscriptions
   WHERE (_subscription_code IS NOT NULL AND subscription_code = _subscription_code)
      OR (_customer_code IS NOT NULL AND customer_code = _customer_code)
   ORDER BY (subscription_code = _subscription_code) DESC NULLS LAST LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;

  IF NOT _final THEN
    IF s.status = 'cancelled' THEN RETURN 'duplicate'; END IF;
    UPDATE public.pro_subscriptions SET status = 'ending', updated_at = now() WHERE customer_code = s.customer_code;
    INSERT INTO public.subscription_events (tutor_id, event, meta) VALUES (s.tutor_id, 'will_not_renew', jsonb_build_object('customer', s.customer_code));
    RETURN 'ending';
  END IF;

  IF s.status = 'cancelled' THEN RETURN 'duplicate'; END IF;
  UPDATE public.pro_subscriptions SET status = 'cancelled', updated_at = now() WHERE customer_code = s.customer_code;
  -- Only downgrade if the tutor has no OTHER live subscription (e.g. they re-subscribed under another email).
  IF s.tutor_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.pro_subscriptions o WHERE o.tutor_id = s.tutor_id
         AND o.customer_code <> s.customer_code AND o.status IN ('active','ending')) THEN
    PERFORM app.apply_plan(s.tutor_id, 'free', _free_member_limit);
    INSERT INTO public.subscription_events (tutor_id, event, meta) VALUES (s.tutor_id, 'deactivated', jsonb_build_object('customer', s.customer_code));
    RETURN 'downgraded';
  END IF;
  RETURN 'cancelled';
END $$;

GRANT EXECUTE ON FUNCTION
  public.begin_payment(text, text, uuid, integer, text),
  public.settle_payment(text, integer, text, text, boolean, integer, text, integer, numeric),
  public.link_pro_subscription(text, text),
  public.end_pro_subscription(text, text, boolean, integer)
TO app_runtime;
