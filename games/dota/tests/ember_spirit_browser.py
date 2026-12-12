from registered_hero_browser import run_browser


def check(page, start):
    chains, fist, guard, remnant = page.spells
    page.cast(0)
    hit = page.probe('awaitEvent', 'searingChainsTick', 0)
    assert hit['target'] == start['target'] and hit['amount'] == 6000
    cage = page.pixels('chains', chains['buff']['model'])
    assert any(value['attachedTo'] == start['target'] for value in cage['roles'])
    page.shot('chains')
    page.cast(1)
    strike = page.probe('awaitEvent', 'sleightStrike', 1)
    assert strike['amount'] == strike['baseAmount'] + 2000
    page.pixels('sleight', fist['effect']['model'])
    page.shot('sleight')
    page.probe('step', 5)
    page.cast(2)
    page.pixels('guard', guard['effect']['model'])
    page.shot('guard')
    page.replay(2)
    page.cast(3)
    page.probe('step', 9)
    page.pixels('remnant', remnant['effects'][2]['model'])
    page.shot('remnant')
    page.cast(5)
    explosion = page.probe('awaitEvent', 'fireRemnantExplosion', 5)
    assert explosion['victims'] == 1 and explosion['amount'] == 7500
    page.pixels('explosion', page.combat['abilities']['A2JL']['explosion']['model'])
    page.shot('explosion')
    page.row.update({'chains': hit, 'strike': strike, 'explosion': explosion})
    return ['cast', 'groundCast', 'cast', 'groundCast', 'groundCast']


if __name__ == '__main__':
    run_browser('ember-spirit', 'emberSpirit', 'N0M0', check)
