"""Editorial copy for the eight teaching samples. Match only verbatim OCR readings."""
from app.essay_review import Idiom, anchor_advice, eligible_idioms


def lessons(key, level):
    younger = level in ('primary34', 'primary56')
    if key == '01':
        yield ('喝了有名的綠拿鐵讓我永生難忘', '記憶猶新',
               '我對那次喝有名的綠拿鐵的經驗，至今仍記憶猶新。',
               '事情雖然過去了，卻還記得很清楚。', '「永生難忘」寫出印象很深，換成「記憶猶新」可以強調現在還記得那一幕。')
        term = '受益良多' if younger else '受益匪淺'
        yield ('這次讓學到滿載而歸', term, f'這次見學之旅讓我{term}。',
               '從這次經驗中學到了很多。', '原句用「滿載而歸」說收穫多，這裡可以更明白地寫出是學習上的收穫。')
    elif key == '02':
        yield ('裡面的養生用品星羅棋布', '琳瑯滿目', '裡面的養生用品琳瑯滿目。',
               '眼前擺滿各式各樣的好東西。', '「星羅棋布」著重分布得很廣。這裡接著寫看得眼花，重點在眼前的商品多。')
        for verb in ('直直衝向', '直衝向'):
            yield (f'導覽完後我{verb}購物區買東西', '迫不及待', '導覽完後，我迫不及待地衝向購物區買東西。',
                   '心裡很急，一刻也不想等。', f'「{verb}」寫出導覽一結束就往購物區跑，用這個成語強調動作有多急。')
    elif key == '03':
        yield ('角標有紅色、藍色、黃色、綠色', '五顏六色', '角標五顏六色，有紅色、藍色、黃色和綠色。',
               '顏色很多，色彩豐富。', '先用「五顏六色」說明角標的特色，再一一列出你看到的四種顏色。')
        yield ('科學教育館裡面有很多遊戲可以玩', '五花八門', '科學教育館裡有五花八門的遊戲可以玩。',
               '種類很多，各有不同。', '「很多」說的是數量，後面還介紹了不同玩法，可以用「五花八門」帶出這些變化。')
    elif key == '04':
        yield ('還有一個好玩的丟球有排名', '樂在其中', '還有一個會排名的丟球遊戲，讓我樂在其中。',
               '在做一件事的時候感到快樂。', '你已經用「好玩」形容丟球，改寫後把重點放在玩遊戲時的樂趣。')
        for word, digit in [('的', '一'), ('敬', '二'), ('較', '一')]:
            gap = f'零點零{digit}公分'
            yield (f'我們跟第一名{word}差{gap}', '不相上下', f'我們和第一名的成績不相上下，只差{gap}。',
                   '雙方非常接近，難分高下。', f'「{gap}」就是兩隊成績很接近的證據。把數字留在成語後面，讀者更能看出差距有多小。')
    elif key == '05':
        yield ('裡面有許多中藥那個畫面讓我驚嘆不已滿滿的的中藥材', '琳瑯滿目',
               '裡面的中藥材琳瑯滿目，讓我驚嘆不已。', '眼前擺滿各式各樣的好東西。',
               '「許多」和「滿滿的」都在寫中藥材多，合在一起寫，就能接著說你看到時的感受。')
        term = '筋疲力盡' if younger else '疲憊不堪'
        yield ('回到學校很累很想休息。', term, f'回到學校時，我已經{term}，很想休息。',
               '累得幾乎沒有力氣了。', '「很累」後面緊接著「很想休息」，可以把疲累的程度寫得更清楚。')
    elif key == '06':
        term = '堅持不懈' if younger else '鍥而不捨'
        yield ('在不斷的努力下我們終於破了紀錄', term, f'我們{term}地努力，終於打破了紀錄。',
               '一直努力做下去，沒有放棄。', '「不斷」寫出努力的過程，保留後面的「終於」，就能讀出這份堅持帶來的成果。')
    elif key == '08':
        yield ('所以我共拿到二個禮物，我覺得非常開心。', '心花怒放', '我一共拿到兩份禮物，心花怒放。',
               '高興得像心裡開了花一樣。', '「非常開心」已經寫出了收到禮物的心情，用花開的樣子來形容這份快樂。')
        yield ('都吃得很快，一下子就剩下兩盤了', '風捲殘雲', '大家吃起來像風捲殘雲，一下子就只剩下兩盤了。',
               '像大風捲走雲一樣，一下子就掃光了大半。', '「吃得很快」和「一下子就剩下兩盤」正好寫出桌上的菜很快就少了。')
    elif key == '09':
        quote = '我們的塔搖搖欲墜，結果手一放開就倒了'
        if younger:
            yield (quote, '不堪一擊', '我們的塔不堪一擊，手一放開就倒了。',
                   '非常脆弱，經不起一點考驗。', '「手一放開就倒了」讓人看出這座塔有多脆弱。')
        else:
            yield (quote, '功虧一簣', '我們的塔搖搖欲墜，手一放開就倒了，真是功虧一簣！',
                   '事情就快成功，卻在最後一步失敗了。', '塔已經疊起來了，卻在放手時倒下。把成語放在最後，點出功夫就差在這一步。')


def curate(key, reviews):
    text = '\n\n'.join(page['original_text'] for page in reviews)
    for review in reviews:
        paragraphs = review['original_text'].split('\n\n')
        items = [Idiom(paragraph=i, quote=quote, term=term, rewrite=rewrite, meaning=meaning, location=why)
                 for quote, term, rewrite, meaning, why in lessons(key, review['level'])
                 for i, paragraph in enumerate(paragraphs, 1) if quote in paragraph]
        review['idioms'] = anchor_advice(eligible_idioms(items, text), paragraphs, [])
        if len(items) != len(review['idioms']) or any(n['needs_review'] for n in review['idioms']):
            raise ValueError(f'{key}: check wording and anchors')
    if not any(r['idioms'] for r in reviews):
        raise ValueError(f'{key}: no matching quote in this reading')
