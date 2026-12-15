function manuscriptExample(template) {
  const title = '中秋節';
  const paragraphs = [
    '月亮還沒升起來，阿公已經搬了四張竹椅，在院子裡排成一列。我問他要等誰，他朝東邊那棟新蓋的大樓努努嘴，說：「等老朋友啊。去年從屋頂那裡就看得見了，今年不知道要等到幾點。」他又把椅子往左挪了一點。',
    '我跑進廚房，幫媽媽把柚子剝開。果皮裂開時，細細的汁液噴到鼻尖，酸得我瞇起眼睛。妹妹挑了最大的一塊柚子皮，往頭上一扣，跑到院子裡問阿公好不好看。阿公笑得肩膀直抖，連手裡那杯茶也灑了一半。妹妹還嫌不夠，硬是給他也戴了一頂。',
    '天漸漸暗了，對面一扇扇窗子接著亮起來，只有我們等的那盞燈遲遲沒亮。我有點坐不住了，乾脆提議到河堤上去找月亮。阿公指指膝蓋，搖了搖頭。我正想說那就算了，妹妹忽然從門口喊：「你們來這裡蹲下看看！」',
    '原來，從巷口兩棟樓房中間那道窄窄的縫望出去，正好看得見一輪圓月。我跑回去搬竹椅，妹妹端著柚子，媽媽牽著阿公慢慢走過來。四張椅子把巷口擠得滿滿的。阿公仰著臉，輕輕說了一聲：「好久不見。」這次我知道他在跟誰說話了。'
  ];
  const {columns, rows, width, height} = template;
  if (columns !== 24 || rows !== 25 || template.excluded_columns[0] !== columns - 1) {
    throw Error('示範稿紙規格不符');
  }
  const lines = [Array.from(title)];
  for (const paragraph of paragraphs) {
    const chars = ['', '', ...paragraph];
    while (chars.length) lines.push(chars.splice(0, rows));
  }
  if (lines.length > columns) throw Error('示範文字超出稿紙');

  const paper = document.createElement('canvas');
  paper.width = width;
  paper.height = height;
  const ctx = paper.getContext('2d');
  const w = width / columns, h = height / rows;
  ctx.fillStyle = '#fffdf6';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cells = [];
  for (let column = columns - 1; column >= 0; column--) {
    for (let row = 0; row < rows; row++) {
      const text = lines[columns - 1 - column]?.[row] || '';
      const x = column * w, y = row * h;
      const excluded = column === columns - 1;
      ctx.strokeStyle = '#b6cbd2';
      ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
      ctx.fillStyle = excluded ? '#174574' : '#192a3f';
      ctx.font = `${excluded ? 'bold 48' : '44'}px "Kaiti TC", "Songti TC", serif`;
      ctx.fillText(text, x + w / 2, y + h / 2 + 2);
      cells.push({
        cell_id: `c${String(column).padStart(2, '0')}_r${String(row).padStart(2, '0')}`,
        column, row, bbox: [x, y, x + w, y + h], role: excluded ? 'title' : 'body',
        excluded, text, raw_text: text, ocr_text: text, blank: !text, needs_review: false
      });
    }
  }
  const focus = cells.find(cell => !cell.excluded && cell.text);
  const image = paper.toDataURL('image/png');
  const result = {
    schema_version: 2, template, original: image, normalized: image, cells,
    metadata: {title, title_source: 'grid', seat_number: ''},
    ocr_completed: true, recognition_source: 'typeset_example',
    source_notice: '自編示範稿，文字由排版產生，未執行 OCR 或 AI 批改。'
  };
  return {result, focus, paper};
}
