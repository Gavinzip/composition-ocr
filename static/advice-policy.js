(function(root) {
  const labels = {
    issue: '建議刪改', develop: '待補寫', verify: '待確認',
    wording: '可選用詞優化', expansion: '可選擴寫｜若當時確有這個經驗'
  };

  function focusKind(item, review) {
    const task = `${review.title || ''} ${review.instructions || ''}`;
    const explanation = `${item.basis || ''} ${item.reason || ''}`;
    if (item.needs_review || item.kind === 'verify' || !item.quote || !item.basis?.trim() || !item.reason?.trim()) {
      return 'verify';
    }
    if (item.kind === 'develop' ||
        /待補寫|未寫完|未完成|尚未交代|未交代|沒有交代|尚未寫|內容[較太]少|篇幅不足|尚缺|尚未展開/.test(explanation) &&
        /補寫|補充|增寫|具體|交代|展開|描寫/.test(item.suggestion)) {
      return 'develop';
    }
    if (/不能.{0,8}判|無法.{0,8}判|難以判|未必|不一定|不足以|無從|不確定|無依據|沒有依據/.test(explanation)) {
      return 'verify';
    }
    if (item.quote.trim() === review.original_text?.trim()) return 'verify';
    if (item.category === 'inconsistency') {
      return /矛盾|不一致|衝突|不相符|相反/.test(explanation) ? 'issue' : 'verify';
    }
    if (!review.title?.trim()) return 'verify';
    const context = `${task} ${review.original_text || ''}`.replace(/(?:不(?:可|得|能)|禁止|不允許)(?:使用|加入|寫)?(?:想像|幻想|虛構|夢境)/g, '');
    if (/幻想|夢境|做夢|夢見|夢到|夢裡|夢中|想像|假如|童話|虛構|科幻/.test(context)) return 'verify';
    const requiresReality = /真實|親身|實際經[歷驗]|寫實|不得虛構|不可虛構/.test(task);
    const contradiction = /不符|矛盾|衝突|不可能|不存在|已滅絕|無法發生|違反|違背/.test(explanation);
    const unrelated = /無關|偏離|無關聯|未呼應/.test(explanation);
    return (requiresReality && contradiction) || unrelated ? 'issue' : 'verify';
  }

  function improvementKind(item) {
    const reason = item.reason || '';
    const added = (item.replacement || '').split(/[，。！？；]/u).filter(s => s.trim() && !item.quote.includes(s));
    const conditional = /若|如果|如確有|假使|倘若|前提|確實有/.test(reason) &&
      /經驗|經歷|實際|事實|確有|真的|當時|親身|發生過/.test(reason);
    const extra = /增[加添補]|加入|補[寫足充上]|新[增的]|擴寫/.test(reason) &&
      /經驗|事件|情節|動作|感官|感受|細節|經過|場景|事實/.test(reason);
    if (item.kind === 'expansion' || conditional || extra ||
        (added.length && item.replacement.includes(item.quote.replace(/[。！？]$/u, '')) && /[，；]/u.test(item.replacement))) {
      return 'expansion';
    }
    return 'wording';
  }

  function interpret(review) {
    return {
      ...review,
      focus: (review.focus || []).map(item => ({...item, interpretation: focusKind(item, review)})),
      improvements: (review.improvements || []).map(item => ({...item, interpretation: improvementKind(item)}))
    };
  }

  function showRange(item) {
    return !item.needs_review && ['issue', 'wording', 'expansion'].includes(item.interpretation);
  }

  function suggestion(item) {
    if (item.interpretation === 'verify') return item.anchor_reason || '請先確認題意、上下文與原稿，不據此刪改。';
    return item.suggestion || item.replacement || '';
  }

  const policy = {interpret, labels, showRange, suggestion};
  if (typeof module !== 'undefined') module.exports = policy;
  else root.AdvicePolicy = policy;
})(typeof window === 'undefined' ? globalThis : window);
