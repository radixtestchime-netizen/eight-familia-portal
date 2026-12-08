/* エイトファミリア社内ポータル - プッシュ通知用 Service Worker
 * 役割：
 *  - push イベント：サーバー（sendPushToUsers）から届いた通知データを画面に表示する
 *  - notificationclick イベント：通知をタップ（クリック）した時に、既に開いている
 *    ポータルのタブがあればそれを前面に出し（該当のURLへ移動）、無ければ新しいタブで開く
 *
 * 通常のページ読み込み処理（fetch等）には一切関与しない。プッシュ通知の表示・
 * クリック時の画面遷移だけを担当する最小限の Service Worker。
 */

self.addEventListener('install', function (event) {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  var title = data.title || 'エイトファミリア社内ポータル';
  var options = {
    body: data.body || '',
    icon: '/mascot.png',
    badge: '/mascot.png',
    data: { url: data.url || '/' },
    tag: data.tag || undefined
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var targetUrl = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            try { client.navigate(targetUrl); } catch (e) { /* ブラウザによってはnavigate未対応のため無視する */ }
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
