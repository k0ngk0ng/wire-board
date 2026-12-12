from registered_hero_browser import run_browser


def check(page, start):
    summon, howl, feral, form = page.spells
    assert feral['kind'] == 'passive'
    assert page.evaluate('document.querySelector(\'[data-command="cast-2"]\').disabled')
    page.cast(0)
    wolves = page.evaluate('window.dota.inspect().visibleObjects.filter(u=>u.type==="o005"&&u.kind==="summoned")')
    assert len(wolves) == 2
    page.row['wolves'] = wolves
    spirit = page.pixels('wolves', summon['effect']['model'])
    assert {value['attachedTo'] for value in spirit['roles']} == {unit['battleId'] for unit in wolves}
    page.shot('wolves')
    page.cast(1)
    page.pixels('caster', howl['effect']['model'])
    target = page.pixels('buff', howl['buff']['model'])
    recipients = {value['attachedTo'] for value in target['roles']}
    assert start['source'] in recipients and all(unit['battleId'] in recipients for unit in wolves)
    page.shot('howl')
    page.replay(1)
    page.cast(3)
    page.probe('step', 2)
    page.pixels('transformation', form['effects'][0]['model'])
    page.shot('transformation')
    page.probe('step', 30)
    page.command('attack', 'a')
    page.tap(page.probe('aim', 'unit'))
    strike = page.probe('awaitEvent', 'strike', 3)
    assert strike['target'] == start['target']
    page.row['strike'] = strike
    page.shot('shapeshift')
    return ['cast', 'cast', 'cast', 'attack']


if __name__ == '__main__':
    run_browser('lycan', 'lycan', 'U008', check)
