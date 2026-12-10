import re

from economy_data import rawcode


def build_spell_protection(combat):
    block = combat.function('NNI')
    immunity = combat.function('RKI')
    pattern = r'GetUnitAbilityLevel\(u,(\d+)\)'
    key = re.search(r'\(\((\d+)\)\)', immunity)
    if key is None:
        raise ValueError('Original RKI native integer key is missing')
    return {'spellBlock': {'indicators': [rawcode(value) for value in re.findall(pattern, block)], 'nativeConsumptionOrderingObserved': False}, 'magicImmunity': {'abilities': [rawcode(value) for value in re.findall(pattern, immunity)], 'nativeIntegerKey': int(key[1])}, 'sourceFunctions': ['NNI', 'RKI']}
