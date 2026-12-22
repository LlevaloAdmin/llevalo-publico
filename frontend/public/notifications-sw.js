self.addEventListener('push', event => {
  if (!event.data) return;

  event.waitUntil((async () => {
    let payload;
    try {
      payload = event.data.json();
    } catch (error) {
      console.error('No se pudo leer el mensaje push:', error);
      return;
    }

    const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
    const isAdminPayment = data?.kind === 'admin_payment_pending';
    const isAdminWallet = data?.kind === 'admin_wallet_pending';
    const isAdminAd = data?.kind === 'admin_ad_pending';
    const isPromotion = data?.kind === 'promotion';
    if (!data || (!isAdminPayment && !isAdminWallet && !isAdminAd && !isPromotion && data.kind !== 'driver_order' && data.kind !== 'driver_update')) return;

    const orderId = Number(data.orderId);
    const walletTopUpId = Number(data.walletTopUpId);
    const adId = Number(data.adId);
    if (!isPromotion && !isAdminAd && !isAdminWallet && (!Number.isSafeInteger(orderId) || orderId < 1)) return;
    if (isAdminWallet && (!Number.isSafeInteger(walletTopUpId) || walletTopUpId < 1)) return;
    if (isAdminAd && (!Number.isSafeInteger(adId) || adId < 1)) return;

    let body = typeof data.body === 'string' ? data.body : 'Abre Llévalo para revisar la actualización.';
    const isNewOrder = data.kind === 'driver_order';
    if (isNewOrder) {
      const deadline = typeof data.deadline === 'string' ? Date.parse(data.deadline) : NaN;
      const seconds = Number.isFinite(deadline)
        ? Math.ceil((deadline - Date.now()) / 1000)
        : 60;
      if (seconds <= 0) return;
      const progress = Math.max(0, Math.min(12, Math.ceil(seconds / 10)));
      body = `${data.serviceType === 'viajes' ? 'Viaje' : 'Envío'} disponible · ${seconds}s\n${'█'.repeat(progress)}${'░'.repeat(12 - progress)}`;
    }

    await self.registration.showNotification(
      typeof data.title === 'string' ? data.title : 'Aviso de Llévalo',
      {
        body,
        icon: '/logo.png',
        badge: '/logo.png',
        tag: `${data.kind}-${isPromotion ? 'general' : isAdminAd ? adId : isAdminWallet ? walletTopUpId : orderId}`,
        renotify: true,
        requireInteraction: !isPromotion && (isNewOrder || isAdminPayment || isAdminWallet || isAdminAd),
        vibrate: !isPromotion && (isNewOrder || isAdminPayment || isAdminWallet || isAdminAd) ? [160, 80, 160] : undefined,
        actions: isNewOrder
          ? [
            { action: 'apply', title: 'Postularme' },
            { action: 'ignore', title: 'Ignorar' }
          ]
          : [],
        data: { orderId, walletTopUpId, adId, kind: data.kind }
      }
    );
  })());
});

self.addEventListener('notificationclick', event => {
  const notification = event.notification;
  const data = notification.data || {};
  const orderId = Number(data.orderId);
  const adId = Number(data.adId);
  const isAdminPayment = data.kind === 'admin_payment_pending';
  const isAdminWallet = data.kind === 'admin_wallet_pending';
  const isAdminAd = data.kind === 'admin_ad_pending';
  const isPromotion = data.kind === 'promotion';
  const action = event.action === 'apply' ? 'apply' : event.action === 'ignore' ? 'ignore' : 'open';
  notification.close();

  if (action === 'ignore') return;

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (!('focus' in client)) continue;
      await client.focus();
      if (isPromotion) {
        return;
      } else if (isAdminPayment) {
        client.postMessage({
          type: 'admin-payment-notification-action',
          orderId: Number.isSafeInteger(orderId) ? orderId : null
        });
      } else if (isAdminWallet) {
        client.postMessage({
          type: 'admin-wallet-notification-action',
          walletTopUpId: Number.isSafeInteger(Number(data.walletTopUpId)) ? Number(data.walletTopUpId) : null
        });
      } else if (isAdminAd) {
        client.postMessage({
          type: 'admin-ad-notification-action',
          adId: Number.isSafeInteger(adId) ? adId : null
        });
      } else {
        client.postMessage({
          type: 'driver-notification-action',
          action,
          orderId: Number.isSafeInteger(orderId) ? orderId : null
        });
      }
      return;
    }

    const url = new URL('/', self.location.origin);
    if (isPromotion) {
      await self.clients.openWindow(url.toString());
      return;
    }
    url.searchParams.set('notificationAction', isAdminPayment ? 'admin-payment' : isAdminWallet ? 'admin-wallet' : isAdminAd ? 'admin-ad' : action);
    if (Number.isSafeInteger(orderId)) url.searchParams.set('orderId', String(orderId));
    if (isAdminWallet && Number.isSafeInteger(Number(data.walletTopUpId))) {
      url.searchParams.set('walletTopUpId', String(data.walletTopUpId));
    }
    if (isAdminAd && Number.isSafeInteger(adId)) url.searchParams.set('adId', String(adId));
    await self.clients.openWindow(url.toString());
  })());
});
