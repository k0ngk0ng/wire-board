from registered_hero_browser import run_browser


def check(page, start):
    oil, blast, flight, lasso = page.spells
    page.cast(0)
    napalm = page.probe('awaitEvent', 'napalmStack', 0)
    assert napalm['target'] == start['target'] and napalm['text'] == '1!'
    page.row['napalm'] = napalm
    drops = page.pixels('napalm', oil['effect']['model'])
    assert drops['roots'] >= 9
    page.shot('napalm')
    page.cast(2)
    page.pixels('firefly', flight['trail']['model'])
    pulse = page.probe('awaitEvent', 'fireflyPulse', 2)
    assert pulse['victims'] == 1 and pulse['amount'] == 750
    burn = page.probe('awaitEvent', 'napalmBurn', 0)
    assert burn['firefly'] and burn['amount'] == 375
    page.row['pulse'] = pulse
    page.shot('firefly')
    page.cast(3)
    leash = page.pixels('lasso', lasso['effect']['model'])
    assert any(role['attachment'] == 'chest' and role['attachedTo'] == start['target'] for role in leash['roles'])
    page.shot('lasso')
    page.replay(3)
    page.cast(1)

    def projectile():
        return page.evaluate('window.dota.inspect().visibleObjects.find(u=>u.type==="' + blast['missile'] + '"&&u.kind==="summoned")')

    page.probe('step', 1)
    origin = projectile()
    assert origin and origin['hp'] > 0
    page.probe('step', 2)
    page.browser('wait', '--fn', 'window.dota.inspect().visibleObjects.some(u=>u.battleId===' + str(origin['battleId']) + '&&u.x>' + str(origin['x']) + ')', '--timeout', 6000)
    current = projectile()
    assert current['battleId'] == origin['battleId'] and current['x'] > origin['x']
    page.row['missile'] = [origin, current]
    page.shot('flamebreak')
    hit = page.probe('awaitEvent', 'flamebreakImpact', 1)
    assert hit['victims'] == 1 and hit['steps'] > 2
    page.row['impact'] = hit
    return ['groundCast', 'cast', 'cast', 'groundCast']


if __name__ == '__main__':
    run_browser('batrider', 'batrider', 'O016', check)
