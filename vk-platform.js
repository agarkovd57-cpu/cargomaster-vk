// CargoMaster 9.1 platform adapter for VK Mini App 54963671.
const appId = '54963671';
const progressKey = 'cargo_master_progress_v1';
const monetizationEnabled = false;
const rewarded = { ad_format: 'reward' };

function within(promise, milliseconds) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('VK Bridge timeout')), milliseconds);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export async function initPlatform(_mode, events) {
  const bridge = window.vkBridge;
  const launch = new URLSearchParams(location.search);
  let connected = false;
  let load = Promise.resolve();
  let pending = Promise.resolve();
  let queued = false;
  let cloudLoaded = false;
  let sentValue;
  const send = (method, params, timeout = 4000) =>
    within(Promise.resolve().then(() => bridge.send(method, params)), timeout);

  if (launch.get('vk_app_id') === appId && bridge?.isEmbedded()) {
    try {
      connected = (await send('VKWebAppInit')).result === true;
    } catch {
      // The game can start with browser storage if VK is unavailable.
    }
  }

  if (connected) {
    bridge.subscribe(({ detail }) => {
      if (detail?.type === 'VKWebAppViewHide') events.pause(true);
      if (detail?.type === 'VKWebAppViewRestore') events.pause(false);
    });
  }

  const storageAvailable = connected && bridge.supports('VKWebAppStorageGet') &&
    bridge.supports('VKWebAppStorageSet');
  const canReward = () => monetizationEnabled && connected &&
    bridge.supports('VKWebAppCheckNativeAds') && bridge.supports('VKWebAppShowNativeAds');

  function save() {
    if (!storageAvailable || queued) return;
    queued = true;
    pending = pending.then(async () => {
      await load;
      queued = false;
      if (!cloudLoaded) return;
      const { open, done, stars } = events.snapshot();
      const sharedStars = Object.entries(stars).filter(([id]) => id.length < 8);
      // Keep permanent progress and the 60 most recent daily results in VK.
      const recentStars = Object.entries(stars).filter(([id]) => id.length === 8)
        .sort(([a], [b]) => Number(b.slice(1)) - Number(a.slice(1)))
        .slice(0, 60);
      const value = JSON.stringify({ open, done, stars: Object.fromEntries([...sharedStars, ...recentStars]) });
      if (value === sentValue) return;
      if ((await send('VKWebAppStorageSet', { key: progressKey, value })).result) sentValue = value;
    }).catch(() => {});
  }

  return {
    available: connected,
    lang: launch.get('vk_language') || 'ru',
    gameplay() {},
    canReward,
    async reward() {
      if (!canReward()) return false;
      try {
        const check = await send('VKWebAppCheckNativeAds', rewarded);
        if (!check.result) return false;
        return (await send('VKWebAppShowNativeAds', rewarded, 180000)).result === true;
      } catch {
        return false;
      }
    },
    save,
    ready() {
      if (!storageAvailable) return;
      load = send('VKWebAppStorageGet', { keys: [progressKey] }).then(({ keys }) => {
        if (!Array.isArray(keys)) return; // A malformed reply is not confirmation of an empty save.
        const value = keys.find(({ key }) => key === progressKey)?.value;
        if (value) {
          sentValue = value;
          events.onCloud(JSON.parse(value));
        }
        cloudLoaded = true;
        save();
      }).catch(() => {});
    },
  };
}
