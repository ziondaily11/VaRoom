'use strict';

const { createNotification } = require('./notifications');
const { extendPlanListings, listingCap } = require('./listingLive');
const { creditVcoinPurchase } = require('./vcoins');

/**
 * One month after `from`, clamped to the month's length: a plan paid on 31
 * January runs to 28 February, not to 3 March as setMonth alone gives (it
 * overflows February and hands the host a free month). UTC throughout, so a
 * billing period never depends on the server's timezone.
 */
function oneMonthAfter(from) {
  const date = new Date(from);
  const target = new Date(Date.UTC(
    date.getUTCFullYear(), date.getUTCMonth() + 1, 1,
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds(),
  ));
  const lastOfMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastOfMonth));
  return target;
}

function paystackStatus(data) {
  const status = String(data && data.status || '').toLowerCase();
  if (status === 'success') return 'succeeded';
  // pay_offline / send_*: a direct charge (M-Pesa) still waiting for the customer, not a failure.
  if (['pending', 'ongoing', 'processing', 'queued', 'pay_offline', 'send_otp', 'send_pin', 'send_phone', 'open_url'].includes(status)) return 'pending';
  if (status === 'abandoned') return 'abandoned';
  if (status === 'reversed' || status === 'refunded') return 'refunded';
  return 'failed';
}

async function applyVerifiedTransaction(supabaseAdmin, transaction) {
  const reference = transaction && transaction.reference;
  if (!reference) throw new Error('Verified Paystack transaction has no reference');
  const { data: payment, error } = await supabaseAdmin.from('billing_payments')
    .select('id,host_id,subscription_id,plan_id,amount_minor,currency,status,paid_at,listing_id,listing_tier,payment_kind,vcoins,niche,billing_interval,provider_payload')
    .eq('provider_reference', reference).maybeSingle();
  if (error) throw new Error('Unable to load billing payment');
  // Paystack creates a fresh transaction reference for each recurring charge.
  // Those references do not have a checkout row, so match renewals through the
  // subscription code returned by the server-side transaction verification.
  if (!payment) return applyVerifiedRenewal(supabaseAdmin, transaction);

  // payment_kind is never null in the table (default 'subscription').
  const kind = payment.payment_kind || 'subscription';
  let status = paystackStatus(transaction);
  const amountMatches = Number(transaction.amount) === Number(payment.amount_minor);
  const currencyMatches = transaction.currency === payment.currency;
  const metadata = transaction.metadata || {};
  const legacyPayment = payment.niche === 'legacy';
  const scopeMatches = (!payment.niche || (legacyPayment ? (!metadata.niche || metadata.niche === 'legacy') : metadata.niche === payment.niche))
    && (!payment.billing_interval || (legacyPayment ? (!metadata.billing_interval || metadata.billing_interval === payment.billing_interval) : metadata.billing_interval === payment.billing_interval));
  // A Silver / Gold credit is bought before its listing exists (publishing
  // fills listing_id later), so it is matched by its tier instead.
  const listingMatches = payment.listing_tier ? metadata.listing_tier === payment.listing_tier : metadata.listing_id === payment.listing_id;
  const kindMatches = {
    // A V-Coin pack: the coins it buys are fixed when the payment row is recorded.
    vcoins: () => metadata.payment_kind === 'vcoins' && Number(metadata.vcoins) === Number(payment.vcoins),
    listing: () => scopeMatches && listingMatches && metadata.payment_kind === 'listing',
    subscription: () => scopeMatches && metadata.plan_id === payment.plan_id && (!payment.listing_id || metadata.listing_id === payment.listing_id),
  }[kind];
  const ownershipMatches = metadata.host_id === payment.host_id && Boolean(kindMatches && kindMatches());
  if (status === 'succeeded' && (!amountMatches || !currencyMatches || !ownershipMatches)) {
    throw new Error('Verified Paystack transaction does not match the VaRoom payment');
  }
  if (payment.status === 'succeeded' && status !== 'succeeded') status = 'succeeded';

  const paymentUpdate = {
    status,
    verified_at: new Date().toISOString(),
    paid_at: status === 'succeeded' ? (transaction.paid_at || payment.paid_at || new Date().toISOString()) : null,
    provider_transaction_id: transaction.id ? String(transaction.id) : null,
    provider_payload: { ...(payment.provider_payload || {}), last_verification: transaction },
  };
  const paymentWrite = supabaseAdmin.from('billing_payments').update(paymentUpdate).eq('id', payment.id);
  // A delayed failure callback must never downgrade a verified success.
  paymentWrite.neq('status', 'succeeded');
  const { data: paymentChanged, error: paymentError } = await paymentWrite.select('id,paid_at');
  if (paymentError) throw new Error('Unable to update billing payment');
  let verifiedPaidAt = transaction.paid_at || (paymentChanged && paymentChanged[0] && paymentChanged[0].paid_at) || payment.paid_at;
  if (status === 'succeeded' && !verifiedPaidAt) {
    const { data: persistedPayment, error: persistedPaymentError } = await supabaseAdmin.from('billing_payments')
      .select('paid_at').eq('id', payment.id).maybeSingle();
    if (persistedPaymentError || !persistedPayment) throw new Error('Unable to load verified payment timestamp');
    verifiedPaidAt = persistedPayment.paid_at || paymentUpdate.paid_at;
  }
  verifiedPaidAt = verifiedPaidAt || paymentUpdate.paid_at;

  if (status === 'succeeded' && kind === 'vcoins') {
    await creditVcoinPurchase(supabaseAdmin, payment);
  } else if (status === 'succeeded' && payment.payment_kind === 'listing') {
    // A Silver / Gold credit waits for the host to publish a listing; its 30
    // days start then (activate_listing_with_entitlement). An older
    // pay-as-you-list payment was bound to its listing, whose term starts now.
    // Activation is tied to the payment record and may be repeated safely after webhook retries.
    const paidAt = verifiedPaidAt;
    if (!payment.listing_tier) {
      const { error: listingError } = await supabaseAdmin.from('listings').update({
        paid_listing_until: new Date(new Date(paidAt).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      }).eq('id', payment.listing_id).eq('host_id', payment.host_id);
      if (listingError) throw new Error('Unable to activate paid listing');
    }
  } else if (status === 'succeeded' && kind === 'subscription') {
    const paidAt = verifiedPaidAt;
    const periodEnd = oneMonthAfter(paidAt);
    const listingAllowanceLimit = await resolveListingAllowanceLimit(supabaseAdmin, payment);
    const subscriptionUpdate = {
      plan_id: payment.plan_id,
      niche: payment.niche || 'legacy',
      status: 'active',
      current_period_start: paidAt,
      current_period_end: periodEnd.toISOString(),
      listing_allowance_limit: listingAllowanceLimit,
      provider_subscription_code: transaction.subscription && transaction.subscription.subscription_code || undefined,
      provider_email_token: transaction.subscription && transaction.subscription.email_token || undefined,
      provider_metadata: transaction,
    };
    Object.keys(subscriptionUpdate).forEach((key) => subscriptionUpdate[key] === undefined && delete subscriptionUpdate[key]);
    const { error: subscriptionError } = await supabaseAdmin.from('host_subscriptions').update(subscriptionUpdate).eq('id', payment.subscription_id);
    if (subscriptionError) throw new Error('Unable to activate host subscription');
    // The plan's listings stay online through the new period; Discover counts from today.
    await extendPlanListings(supabaseAdmin, { hostId: payment.host_id, niche: subscriptionUpdate.niche, until: subscriptionUpdate.current_period_end, since: paidAt, limit: listingAllowanceLimit });
  } else if (kind === 'subscription' && ['failed', 'abandoned', 'refunded'].includes(status)) {
    const { error: subscriptionError } = await supabaseAdmin.from('host_subscriptions').update({ status: 'failed', provider_metadata: transaction }).eq('id', payment.subscription_id).eq('status', 'pending');
    if (subscriptionError) throw new Error('Unable to close failed pending subscription');
  }

  if (payment.payment_kind === 'listing' && payment.listing_id && ['failed', 'abandoned'].includes(status)) {
    const { error: listingError } = await supabaseAdmin.from('listings').update({ publication_state: 'draft' })
      .eq('id', payment.listing_id).eq('host_id', payment.host_id).eq('publication_state', 'payment_pending');
    if (listingError) throw new Error('Unable to return failed listing payment to draft');
  }

  if (['succeeded', 'failed', 'abandoned'].includes(status)) {
    const notificationType = status === 'succeeded' ? 'payment_success' : 'payment_failed';
    const isListing = payment.payment_kind === 'listing';
    const isVcoins = kind === 'vcoins';
    try {
      await createNotification(isVcoins ? {
        recipientUserId: payment.host_id,
        type: notificationType,
        title: status === 'succeeded' ? 'V-Coins added' : 'V-Coin payment failed',
        message: status === 'succeeded'
          ? `${payment.vcoins} V-Coins were added to your Elie balance.`
          : 'Your V-Coin payment was not completed. You have not been charged; you can try again.',
        relatedEntityType: 'payment',
        relatedEntityId: payment.id,
        metadata: { payment_id: payment.id, payment_kind: 'vcoins', status },
        eventKey: `billing:${payment.id}:${status}`,
        supabase: supabaseAdmin,
      } : {
        recipientUserId: payment.host_id,
        type: notificationType,
        title: isListing
          ? (status === 'succeeded' ? 'Listing payment successful' : 'Listing payment failed')
          : (status === 'succeeded' ? 'Subscription payment successful' : 'Subscription payment failed'),
        message: isListing && payment.listing_tier
          ? (status === 'succeeded'
            ? `Your ${payment.listing_tier === 'gold' ? 'Gold' : 'Silver'} listing is paid. Its 30 days start when you publish the listing.`
            : 'Your listing payment was not completed. You can try again.')
          : isListing
          ? (status === 'succeeded' ? 'Your listing payment was verified.' : 'Your listing payment was not completed. Your listing remains a draft.')
          : (status === 'succeeded' ? 'Your subscription payment was verified and your plan is active.' : 'Your subscription payment was not completed. You can try again.'),
        relatedEntityType: isListing ? 'listing' : 'subscription',
        relatedEntityId: isListing ? payment.listing_id : payment.subscription_id,
        metadata: { payment_id: payment.id, payment_kind: isListing ? 'listing' : 'subscription', status },
        eventKey: `billing:${payment.id}:${status}`,
        supabase: supabaseAdmin,
      });
    } catch (notificationError) {
      // A notification write must never undo a verified payment or entitlement.
      console.error('Billing notification delivery failed:', {
        paymentId: payment.id,
        hostId: payment.host_id,
        status,
        message: notificationError.message,
        code: notificationError.code,
      });
    }
  }
  return { payment: { ...payment, ...paymentUpdate }, activated: status === 'succeeded' && Boolean(paymentChanged && paymentChanged.length) };
}

async function resolveListingAllowanceLimit(supabaseAdmin, payment) {
  const transition = payment.provider_payload && payment.provider_payload.listing_allowance_transition;
  if (transition && Object.prototype.hasOwnProperty.call(transition, 'limit')) {
    return transition.limit;
  }
  const { data: plan, error } = await supabaseAdmin.from('billing_plans')
    .select('features').eq('id', payment.plan_id).maybeSingle();
  if (error || !plan) throw new Error('Unable to load the verified subscription allowance');
  const standardLimit = Number(plan.features && plan.features.max_active_listings);
  return Number.isInteger(standardLimit) && standardLimit > 0 ? standardLimit : null;
}

async function applyVerifiedRenewal(supabaseAdmin, transaction) {
  if (paystackStatus(transaction) !== 'succeeded') throw new Error('Billing payment was not found');
  const code = transaction.subscription && transaction.subscription.subscription_code;
  if (!code) throw new Error('Unrecognized Paystack transaction reference');
  const { data: subscription, error: subscriptionLookupError } = await supabaseAdmin.from('host_subscriptions')
    .select('id,host_id,plan_id,provider_subscription_code,niche,status')
    .eq('provider_subscription_code', code).maybeSingle();
  if (subscriptionLookupError || !subscription) throw new Error('Paystack subscription was not found');
  if (!['active', 'past_due', 'cancel_requested'].includes(subscription.status)) throw new Error('Paystack subscription is not renewable');
  const { data: plan, error: planError } = await supabaseAdmin.from('billing_plans')
    .select('id,monthly_amount_minor,currency,billing_interval,niche,features').eq('id', subscription.plan_id).maybeSingle();
  if (planError || !plan || Number(transaction.amount) !== Number(plan.monthly_amount_minor) || transaction.currency !== plan.currency) {
    throw new Error('Recurring Paystack transaction does not match the VaRoom subscription');
  }
  let paidAt = transaction.paid_at || new Date().toISOString();
  const { error: insertError } = await supabaseAdmin.from('billing_payments').insert({
    host_id: subscription.host_id,
    subscription_id: subscription.id,
    plan_id: plan.id,
    niche: subscription.niche || plan.niche || 'legacy',
    billing_interval: plan.billing_interval || 'monthly',
    provider_reference: transaction.reference,
    provider_transaction_id: transaction.id ? String(transaction.id) : null,
    amount_minor: plan.monthly_amount_minor,
    currency: plan.currency,
    status: 'succeeded',
    verified_at: new Date().toISOString(),
    paid_at: paidAt,
    provider_payload: transaction,
  });
  if (insertError && insertError.code !== '23505') throw new Error('Unable to record recurring Paystack payment');
  if (insertError) {
    const { data: existingPayment, error: existingPaymentError } = await supabaseAdmin.from('billing_payments')
      .select('paid_at').eq('provider_reference', transaction.reference).maybeSingle();
    if (existingPaymentError || !existingPayment) throw new Error('Unable to load recurring Paystack payment');
    paidAt = existingPayment.paid_at || paidAt;
  }
  const periodEnd = oneMonthAfter(paidAt);
  const { error: updateError } = await supabaseAdmin.from('host_subscriptions').update({
    status: 'active',
    current_period_start: paidAt,
    current_period_end: periodEnd.toISOString(),
    listing_allowance_limit: listingCap({ billing_plans: plan }),
    provider_metadata: transaction,
  }).eq('id', subscription.id);
  if (updateError) throw new Error('Unable to renew host subscription');
  // A renewal keeps the plan's listings online for the new month; Discover counts from the renewal.
  await extendPlanListings(supabaseAdmin, { hostId: subscription.host_id, niche: subscription.niche || plan.niche || 'legacy', until: periodEnd.toISOString(), since: paidAt, limit: listingCap({ billing_plans: plan }) });
  return { payment: { provider_reference: transaction.reference, status: 'succeeded' }, activated: !insertError };
}

async function updateSubscriptionFromWebhook(supabaseAdmin, code, patch) {
  if (!code) return false;
  const { data: subscription, error: lookupError } = await supabaseAdmin.from('host_subscriptions')
    .select('id,status').eq('provider_subscription_code', code).maybeSingle();
  if (lookupError) throw new Error('Unable to load Paystack subscription');
  if (!subscription) return false;
  const { error } = await supabaseAdmin.from('host_subscriptions').update(patch).eq('id', subscription.id);
  if (error) throw new Error('Unable to update Paystack subscription');
  return true;
}

async function cancelReplacedSubscription(supabaseAdmin, paystack, payment) {
  const replacement = payment && payment.provider_payload && payment.provider_payload.replaces_subscription;
  if (!replacement || replacement.cancelled || !replacement.code || !replacement.token) return false;
  await paystack.disableSubscription({ code: replacement.code, token: replacement.token });
  const { token: _removedToken, ...replacementRecord } = replacement;
  const providerPayload = {
    ...(payment.provider_payload || {}),
    replaces_subscription: { ...replacementRecord, cancelled: true },
  };
  const { error } = await supabaseAdmin.from('billing_payments').update({ provider_payload: providerPayload }).eq('id', payment.id);
  if (error) throw new Error('Unable to record replaced subscription cancellation');
  return true;
}

async function recordWebhookEvent(supabaseAdmin, event) {
  const eventId = String(event.id || (event.data && (event.data.id || event.data.reference)) || '');
  if (!eventId) throw new Error('Paystack event has no stable identifier');
  const providerEventId = `${event.event}:${eventId}`;
  const { data, error } = await supabaseAdmin.from('paystack_webhook_events').insert({
    provider_event_id: providerEventId, event_type: event.event, signature_verified: true, payload: event,
  }).select('id').maybeSingle();
  if (error && error.code === '23505') {
    const { data: existing, error: existingError } = await supabaseAdmin.from('paystack_webhook_events')
      .select('id,processing_status').eq('provider_event_id', providerEventId).maybeSingle();
    if (existingError || !existing) throw new Error('Unable to load existing Paystack webhook event');
    // Failed deliveries are retried safely; processed/ignored events are idempotent no-ops.
    return { duplicate: true, id: existing.id, retry: existing.processing_status === 'failed' };
  }
  if (error) throw new Error('Unable to record Paystack webhook event');
  return { duplicate: false, id: data.id, retry: false };
}

async function markWebhookEvent(supabaseAdmin, id, status, processingError = null) {
  if (!id) return;
  await supabaseAdmin.from('paystack_webhook_events').update({
    processing_status: status, processing_error: processingError, processed_at: new Date().toISOString(),
  }).eq('id', id);
}

module.exports = { paystackStatus, oneMonthAfter, applyVerifiedTransaction, updateSubscriptionFromWebhook, cancelReplacedSubscription, recordWebhookEvent, markWebhookEvent };
