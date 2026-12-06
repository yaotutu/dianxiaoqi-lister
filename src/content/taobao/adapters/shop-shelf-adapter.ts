/** Runs in the isolated world of the selected storefront. No network requests or challenge interaction. */
export async function collectRenderedShopShelf(expectedOrigin: string) {
  const links = new Map<string, string>();
  const deadline = Date.now() + 75_000;
  let lastGrowth = Date.now();
  let lastLoadAnchor: Element | null = null;
  let lastAnchorCount = 0;
  let waitingAtAnchor = false;
  const usedControls = new WeakSet<Element>();
  let reason: 'complete' | 'verification' | 'no_items' | 'unconfirmed' | 'loading_stalled' = 'unconfirmed';
  while (Date.now() < deadline) {
    if (location.origin !== expectedOrigin || /请完成安全验证|访问受限|拖动滑块|请先登录/u.test(document.body?.innerText ?? '')) {
      reason = 'verification';
      break;
    }
    const shelf = document.querySelector('[class*="shopProductShelfArea--"]');
    const before = links.size;
    for (const card of shelf?.querySelectorAll<HTMLAnchorElement>('a.shop-item-card[href]') ?? []) {
      const target = new URL(card.href);
      const id = target.searchParams.get('id');
      if (target.protocol === 'https:' && ['item.taobao.com', 'detail.tmall.com'].includes(target.hostname) && id && /^\d+$/u.test(id)) {
        links.set(id, `https://${target.hostname}/item.htm?id=${id}`);
      }
    }
    if (links.size > before) lastGrowth = Date.now();
    // The storefront puts its pagination state in the shelf footer, not in the product cards.
    const footer = shelf?.querySelector('[class*="loadStatus--"]');
    const status = (footer?.textContent ?? '').trim();
    if (links.size && /^(?:没有更多(?:商品|了)?|已加载全部商品|到底了)[！!。]?$/u.test(status)) {
      reason = 'complete';
      break;
    }
    const loading = /^加载中[.…]*$/u.test(status);
    const root = document.scrollingElement;
    const atBottom = !root || root.scrollHeight - root.scrollTop - innerHeight <= 3;
    if (links.size && shelf) {
      const button = Array.from(shelf.querySelectorAll<HTMLButtonElement>('button[type="button"],button:not([type])')).find(item =>
        !item.disabled && item.getAttribute('aria-disabled') !== 'true' && item.getClientRects().length > 0 &&
        /^(下一页|加载更多)$/u.test(item.innerText.trim()) && !usedControls.has(item),
      );
      if (button && !loading) {
        // Only click an explicit shelf control; never follow arbitrary links or retry verification.
        usedControls.add(button);
        button.click();
        lastGrowth = Date.now();
      } else {
        // Bring the shelf's own loader into view, including within nested scroll containers.
        const anchor = shelf.querySelector('[class*="loadmoreFlag--"]') ?? footer;
        if (typeof anchor?.scrollIntoView === 'function') {
          if (anchor !== lastLoadAnchor || links.size !== lastAnchorCount) {
            anchor.scrollIntoView({ block: 'center', inline: 'nearest' });
            lastLoadAnchor = anchor;
            lastAnchorCount = links.size;
            lastGrowth = Date.now();
          }
          waitingAtAnchor = true;
        } else if (!atBottom) {
          window.scrollBy(0, Math.max(200, Math.floor(innerHeight * 0.8)));
        }
      }
    }
    if (Date.now() - lastGrowth >= 30_000 && (!links.size || atBottom || waitingAtAnchor)) {
      reason = !links.size ? 'no_items' : loading ? 'loading_stalled' : 'unconfirmed';
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  return { links: [...links.values()], reason };
}
