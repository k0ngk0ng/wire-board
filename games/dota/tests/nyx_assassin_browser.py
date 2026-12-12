from registered_hero_browser import run_browser


def check(page, start):
    impale, burn, shell, vendetta = page.spells
    page.cast(0)
    lift = page.probe('awaitEvent', 'impaleLift', 0)
    assert lift['target'] == start['target']
    page.pixels('impale', impale['hitEffect']['model'])
    page.shot('impale')
    land = page.probe('awaitEvent', 'impaleLand', 0)
    assert land['target'] == start['target'] and land['stunMs'] == 750 and land['amount'] == 6000
    assert page.probe('state', 0)['stunUntil'] == land['frame'] + 15
    page.row['impale'] = {'lift': lift, 'landing': land}
    page.cast(1)
    hit = page.probe('awaitEvent', 'nyxManaBurn', 1)
    assert hit['target'] == start['target'] and hit['burnt'] > 0 and hit['amount'] == hit['burnt'] * 75
    assert hit['text'] == '-' + str(hit['burnt'])
    page.row['manaBurn'] = hit
    model = page.pixels('mana-burn', burn['effect']['model'])
    assert any(role['attachment'] == 'chest' and role['attachedTo'] == start['target'] for role in model['roles'])
    page.shot('mana-burn')
    page.cast(2)
    page.probe('step', 7)
    visible = []
    for art in shell['attachments']:
        sample = page.pixels(art['attachment'], art['model'], current=True)
        assert any(role['attachment'] == art['attachment'] and role['attachedTo'] == start['source'] for role in sample['roles'])
        if sample['pixels'] >= 4 and sample['maximum'] > 12:
            visible.append(art['attachment'])
    assert visible, page.row['pixels']
    page.row['visibleMounts'] = visible
    page.shot('carapace')
    page.replay(2)
    page.cast(3)
    page.shot('vendetta')
    page.command('attack', 'a')
    page.tap(page.probe('aim', 'unit'))
    backstab = page.probe('awaitEvent', 'nyxBackstab', 3)
    assert backstab['amount'] == vendetta['levels'][0]['backstabDamage'] * 100
    assert backstab['target'] == start['target']
    page.row['backstab'] = backstab
    return ['groundCast', 'cast', 'cast', 'cast', 'attack']


if __name__ == '__main__':
    run_browser('nyx-assassin', 'nyxAssassin', 'U000', check)
