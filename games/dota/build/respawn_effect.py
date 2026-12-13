from archive import normalize
from combat_data import sound_events
from extract import model_path, string_sections
from level_up import animation


def build_respawn_effect(combat, heroes):
    for name in ['I5O', 'BG2', 'SQ2']:
        if 'call ReviveHeroLoc(AD1,I2O,true)' not in combat.function(name):
            raise ValueError('Missing original hero revival effect in ' + name)
    fields = string_sections(combat.read(r'Units\CommonAbilityFunc.txt'))
    revive = fields['Arev']
    if combat.tables['AbilityData']['Arev']['code'] != 'Arev' or revive['Order'] != 'revive' or revive['Targetart'] != fields['Aque']['Targetart']:
        raise ValueError('Hero revival data mismatch')
    art = [normalize(model_path(name)) for name in revive['Targetart'].split(',')]
    races = {h['id']: combat.tables['UnitData'][h['id']]['race'] for h in heroes.values()}
    models = {}
    for race in sorted(set(races.values())):
        model = f'abilities\\spells\\{race}\\revive{race}\\revive{race}.mdx'
        if model not in art:
            raise ValueError('No original revival effect for ' + race)
        body = combat.read(model)
        sequence = animation(body, 'Stand', False)[1]
        if sequence['durationMs'] != 3333 or sound_events(body) != {'AHRV'}:
            raise ValueError('Revival model changed for ' + race)
        models[race] = combat.resource(model)
    return {'models': models, 'races': races, 'durationMs': sequence['durationMs'], 'sequence': sequence['sequence'],
            'attachment': revive.get('Targetattach', 'origin')}
