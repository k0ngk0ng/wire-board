from registered_hero_browser import run_browser


def check(page, start):
    smash, roll, grip, magnet = page.spells
    assert page.evaluate('!document.querySelector(\'[data-command="cast-6"]\')')
    page.cast(5)
    stone = page.evaluate('window.dota.inspect().visibleObjects.find(u=>u.kind==="summoned"&&u.type==="o01X")')
    assert stone and stone['hp'] > 0
    page.row['stone'] = stone
    page.shot('rock')
    page.cast(3)
    pulse = page.probe('awaitEvent', 'magnetizeTick', 3)
    assert pulse['target'] == start['target'] and pulse['amount'] == 1875
    page.pixels('magnetize', magnet['marker']['model'])
    page.shot('magnetize')
    page.command('cast-2', grip['hotkey'])
    page.tap(page.probe('aim', 'ground'))
    page.probe('awaitEvent', 'cast', 2)
    pull = page.probe('awaitEvent', 'earthGripHit', 2)
    assert pull['stone'] and pull['amount'] == 3750
    page.pixels('silence', grip['buff']['model'])
    page.shot('grip')
    page.replay(2)
    page.cast(0)
    page.probe('step', 1)
    page.pixels('smash', smash['effect']['model'])
    page.shot('smash')
    page.probe('awaitEvent', 'earthSmashHit', 0)
    page.cast(1)
    page.probe('step', 12)
    page.shot('rolling')
    hit = page.probe('awaitEvent', 'earthRollHit', 1)
    assert hit['target'] == start['target'] and hit['amount'] == roll['damageHundredths'] * 75 // 100
    page.row.update({'pulse': pulse, 'grip': pull, 'hit': hit})
    grip_op = page.probe('trace')['operations'][7]
    assert grip_op['arg'] == 2 and grip_op['type'] in ['groundCast', 'cast']
    return ['groundCast', 'cast', grip_op['type'], 'cast', 'groundCast']


if __name__ == '__main__':
    run_browser('earth-spirit', 'earthSpirit', 'N0MU', check)
