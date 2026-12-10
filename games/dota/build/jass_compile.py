import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct

from archive import AssetStore, normalize

ROOT = Path(__file__).resolve().parents[3]
PRECEDENCE = {'or': 1, 'and': 2, '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3, '+': 4, '-': 4, '*': 5, '/': 5}
BASE_TYPES = {'integer': None, 'real': None, 'boolean': None, 'string': None, 'code': None, 'handle': None, 'nothing': None, 'null': None}
REAL_LITERAL = re.compile(r'(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+')
INTEGER_LITERAL = re.compile(r'0[xX][0-9A-Fa-f]+|\$[0-9A-Fa-f]+|\d+')
IDENTIFIER_LITERAL = re.compile(r'[A-Za-z_][A-Za-z0-9_]*')


def signed(value):
    value &= 4294967295
    return value - 4294967296 if value & 2147483648 else value


def real_bits(value):
    return struct.unpack('<I', struct.pack('<f', float(value)))[0]


def sha(value):
    return hashlib.sha256(value).hexdigest()


class CompileError(ValueError):
    pass


class Token:
    def __init__(self, kind, value, line, column):
        self.kind = kind
        self.value = value
        self.line = line
        self.column = column


def lex(text, label):
    tokens = []
    position, line, column = 0, 1, 1
    while position < len(text):
        char = text[position]
        if char in ' \t':
            position += 1
            column += 1
            continue
        if char == '\n':
            tokens.append(Token('newline', '\n', line, column))
            position += 1
            line += 1
            column = 1
            continue
        if text.startswith('//', position):
            end = text.find('\n', position)
            end = len(text) if end < 0 else end
            column += end - position
            position = end
            continue
        start, start_column = position, column
        if char == '"':
            position += 1
            value = []
            while position < len(text) and text[position] != '"':
                if text[position] == '\n':
                    raise CompileError(label + ':' + str(line) + ': newline in string')
                if text[position] == '\\':
                    position += 1
                    if position == len(text):
                        raise CompileError(label + ':' + str(line) + ': unterminated string escape')
                    value.append({'n': '\n', 'r': '\r', 't': '\t', '"': '"', '\\': '\\'}.get(text[position], text[position]))
                else:
                    value.append(text[position])
                position += 1
            if position == len(text):
                raise CompileError(label + ':' + str(line) + ': unterminated string')
            position += 1
            tokens.append(Token('string', ''.join(value), line, start_column))
        elif char == "'":
            if position + 5 >= len(text) or text[position + 5] != "'":
                raise CompileError(label + ':' + str(line) + ': invalid FourCC')
            value = text[position + 1:position + 5].encode('latin1')
            tokens.append(Token('integer', signed(int.from_bytes(value, 'big')), line, start_column))
            position += 6
        else:
            match = REAL_LITERAL.match(text, position)
            if match:
                tokens.append(Token('real', real_bits(match[0]), line, start_column))
                position += len(match[0])
            else:
                match = INTEGER_LITERAL.match(text, position)
                if match:
                    value = match[0]
                    number = int(value[1:], 16) if value.startswith('$') else int(value, 16) if value.lower().startswith('0x') else int(value, 10)
                    tokens.append(Token('integer', signed(number), line, start_column))
                    position += len(value)
                else:
                    match = IDENTIFIER_LITERAL.match(text, position)
                    if match:
                        tokens.append(Token('name', match[0], line, start_column))
                        position += len(match[0])
                    elif text[position:position + 2] in ['==', '!=', '<=', '>=']:
                        tokens.append(Token('symbol', text[position:position + 2], line, start_column))
                        position += 2
                    elif char in '()[],=+-*/<>':
                        tokens.append(Token('symbol', char, line, start_column))
                        position += 1
                    else:
                        raise CompileError(label + ':' + str(line) + ':' + str(column) + ': unsupported token ' + repr(char))
        column += position - start
    tokens.append(Token('newline', '\n', line, column))
    tokens.append(Token('eof', '<eof>', line, column))
    return tokens


class Parser:
    def __init__(self, text, label):
        self.tokens = lex(text, label)
        self.position = 0
        self.label = label

    def peek(self, value=None):
        token = self.tokens[self.position]
        return token if value is None else token.value == value

    def take(self, value=None):
        token = self.peek()
        if value is not None and token.value != value:
            self.fail(token, 'expected ' + value + ', found ' + repr(token.value))
        self.position += 1
        return token

    def fail(self, token, message):
        raise CompileError(self.label + ':' + str(token.line) + ':' + str(token.column) + ': ' + message)

    def name(self):
        token = self.take()
        if token.kind != 'name':
            self.fail(token, 'expected identifier')
        return token.value

    def end_line(self):
        if self.peek().kind != 'newline':
            self.fail(self.peek(), 'expected end of line')
        while self.peek().kind == 'newline':
            self.take()

    def declaration(self, constant=False):
        token = self.peek()
        kind = self.name()
        array = self.peek('array')
        if array:
            self.take()
        name = self.name()
        value = None
        if self.peek('='):
            self.take()
            value = self.expression()
        self.end_line()
        return {'type': kind, 'name': name, 'array': array, 'constant': constant, 'initial': value, 'line': token.line}

    def expression(self, minimum=0):
        token = self.take()
        if token.kind in ['integer', 'real', 'string']:
            left = {'kind': 'literal', 'type': token.kind, 'value': token.value, 'line': token.line}
        elif token.value in ['true', 'false', 'null']:
            left = {'kind': 'literal', 'type': 'null' if token.value == 'null' else 'boolean', 'value': 1 if token.value == 'true' else 0, 'line': token.line}
        elif token.value in ['-', '+', 'not']:
            left = {'kind': 'unary', 'operator': token.value, 'value': self.expression(6), 'line': token.line}
        elif token.value == '(':
            left = self.expression()
            self.take(')')
        elif token.value == 'function':
            left = {'kind': 'code', 'name': self.name(), 'line': token.line}
        elif token.kind == 'name':
            if self.peek('('):
                self.take()
                arguments = []
                if not self.peek(')'):
                    while True:
                        arguments.append(self.expression())
                        if not self.peek(','):
                            break
                        self.take()
                self.take(')')
                left = {'kind': 'call', 'name': token.value, 'arguments': arguments, 'line': token.line}
            else:
                left = {'kind': 'variable', 'name': token.value, 'index': None, 'line': token.line}
                if self.peek('['):
                    self.take()
                    left['index'] = self.expression()
                    self.take(']')
        else:
            self.fail(token, 'expected expression')
        while self.peek().value in PRECEDENCE and PRECEDENCE[self.peek().value] >= minimum:
            operator = self.take()
            right = self.expression(PRECEDENCE[operator.value] + 1)
            left = {'kind': 'binary', 'operator': operator.value, 'left': left, 'right': right, 'line': operator.line}
        return left

    def statements(self, stops):
        result = []
        while self.peek().value not in stops:
            token = self.take()
            word = token.value
            if token.kind == 'newline':
                continue
            if token.kind == 'eof':
                self.fail(token, 'unexpected end of file')
            if word == 'local':
                result.append({'kind': 'local', 'declaration': self.declaration(), 'line': token.line})
            elif word == 'set':
                name = self.name()
                index = None
                if self.peek('['):
                    self.take()
                    index = self.expression()
                    self.take(']')
                self.take('=')
                value = self.expression()
                self.end_line()
                result.append({'kind': 'set', 'name': name, 'index': index, 'value': value, 'line': token.line})
            elif word == 'call':
                value = self.expression()
                if value['kind'] != 'call':
                    self.fail(token, 'call requires a function')
                self.end_line()
                result.append({'kind': 'call', 'value': value, 'line': token.line})
            elif word == 'return':
                value = None if self.peek().kind == 'newline' else self.expression()
                self.end_line()
                result.append({'kind': 'return', 'value': value, 'line': token.line})
            elif word == 'exitwhen':
                value = self.expression()
                self.end_line()
                result.append({'kind': 'exitwhen', 'value': value, 'line': token.line})
            elif word == 'loop':
                self.end_line()
                body = self.statements({'endloop'})
                self.take('endloop')
                self.end_line()
                result.append({'kind': 'loop', 'body': body, 'line': token.line})
            elif word == 'if':
                condition = self.expression()
                self.take('then')
                self.end_line()
                branches = [{'condition': condition, 'body': self.statements({'elseif', 'else', 'endif'})}]
                while self.peek('elseif'):
                    self.take()
                    condition = self.expression()
                    self.take('then')
                    self.end_line()
                    branches.append({'condition': condition, 'body': self.statements({'elseif', 'else', 'endif'})})
                otherwise = []
                if self.peek('else'):
                    self.take()
                    self.end_line()
                    otherwise = self.statements({'endif'})
                self.take('endif')
                self.end_line()
                result.append({'kind': 'if', 'branches': branches, 'otherwise': otherwise, 'line': token.line})
            elif word == 'debug':
                self.position -= 1
                self.take('debug')
                statement = self.statements_one()
                result.append({'kind': 'debug', 'body': statement, 'line': token.line})
            else:
                self.fail(token, 'unsupported statement ' + word)
        return result

    def statements_one(self):
        start = self.position
        while self.tokens[self.position].kind != 'newline':
            self.position += 1
        end = self.position
        self.position = start
        saved = self.tokens[end + 1:]
        self.tokens[end + 1:] = [Token('name', 'enddebug', self.tokens[end].line + 1, 1)]
        result = self.statements({'enddebug'})
        self.tokens[end + 1:] = saved
        return result

    def parse(self):
        result = {'types': [], 'globals': [], 'natives': [], 'functions': []}
        while self.peek().kind != 'eof':
            if self.peek().kind == 'newline':
                self.take()
                continue
            constant = False
            if self.peek('constant'):
                self.take()
                constant = True
            token = self.take()
            if token.value == 'type':
                name = self.name()
                self.take('extends')
                result['types'].append({'name': name, 'parent': self.name()})
                self.end_line()
            elif token.value == 'globals':
                self.end_line()
                while not self.peek('endglobals'):
                    constant = False
                    if self.peek('constant'):
                        self.take()
                        constant = True
                    result['globals'].append(self.declaration(constant))
                self.take('endglobals')
                self.end_line()
            elif token.value in ['native', 'function']:
                name = self.name()
                self.take('takes')
                parameters = []
                if self.peek('nothing'):
                    self.take()
                else:
                    while True:
                        parameters.append({'type': self.name(), 'name': self.name()})
                        if not self.peek(','):
                            break
                        self.take()
                self.take('returns')
                returns = self.name()
                self.end_line()
                row = {'name': name, 'parameters': parameters, 'returns': returns, 'line': token.line, 'source': self.label, 'constant': constant}
                if token.value == 'native':
                    result['natives'].append(row)
                else:
                    row['body'] = self.statements({'endfunction'})
                    self.take('endfunction')
                    self.end_line()
                    result['functions'].append(row)
            else:
                self.fail(token, 'unsupported top-level declaration')
        return result


class Compiler:
    def __init__(self, sources):
        self.ast = {'types': [], 'globals': [], 'natives': [], 'functions': []}
        self.sources = {}
        for label, raw in sources:
            text = re.sub(r'\r\n?', '\n', raw.decode('latin1'))
            parsed = Parser(text, label).parse()
            self.sources[label] = {'sha256': sha(raw), 'bytes': len(raw)}
            for key in self.ast:
                for row in parsed[key]:
                    row.setdefault('source', label)
                self.ast[key].extend(parsed[key])
        self.types = dict(BASE_TYPES)
        for row in self.ast['types']:
            self.types[row['name']] = row['parent']
        self.globals = {}
        for index, row in enumerate(self.ast['globals']):
            self.check_type(row['type'])
            if row['name'] in self.globals:
                raise CompileError('duplicate global ' + row['name'])
            self.globals[row['name']] = {**row, 'slot': index, 'scope': 'global'}
        self.natives = {row['name']: {**row, 'id': index} for index, row in enumerate(self.ast['natives'])}
        self.functions = {row['name']: {**row, 'id': index + 1} for index, row in enumerate(self.ast['functions'])}
        self.strings = []
        self.string_ids = {}
        self.labels = 0
        self.current = None
        self.locals = {}
        self.loop_ends = []

    def check_type(self, value):
        if value not in self.types:
            raise CompileError('unknown type ' + value)

    def error(self, node, message):
        raise CompileError(self.current['source'] + ':' + str(node['line']) + ' ' + self.current['name'] + ': ' + message)

    def handle_type(self, value):
        while value in self.types and value is not None:
            if value == 'handle':
                return True
            value = self.types[value]
        return False

    def assignable(self, source, target):
        if source == target or (source == 'integer' and target == 'real'):
            return True
        if source == 'null':
            return self.handle_type(target) or target in ['code', 'string']
        while source in self.types and source is not None:
            source = self.types[source]
            if source == target:
                return True
        return False

    def coerce(self, kind, target, instructions, node):
        if not self.assignable(kind, target):
            self.error(node, 'cannot assign ' + kind + ' to ' + target)
        if kind == 'integer' and target == 'real':
            instructions.append(['i2r', node['line']])
        return instructions

    def label(self):
        self.labels += 1
        return self.labels

    def variable(self, name, node):
        row = self.locals.get(name, self.globals.get(name))
        if row is None:
            self.error(node, 'undefined variable ' + name)
        return row

    def expression(self, node):
        kind = node['kind']
        line = node['line']
        if kind == 'literal':
            value_type = node['type']
            value = node['value']
            if value_type == 'string':
                if value not in self.string_ids:
                    self.string_ids[value] = len(self.strings) + 1
                    self.strings.append(value)
                value = self.string_ids[value]
            result = value_type, [['const', value, line]]
        elif kind == 'variable':
            row = self.variable(node['name'], node)
            instructions = []
            if row['array']:
                if node['index'] is None:
                    self.error(node, 'array requires an index')
                index_type, instructions = self.expression(node['index'])
                if index_type != 'integer':
                    self.error(node, 'array index must be integer')
                instructions.append(['getarray', row['scope'], row['slot'], line])
            else:
                if node['index'] is not None:
                    self.error(node, 'scalar cannot be indexed')
                instructions.append(['get', row['scope'], row['slot'], line])
            result = row['type'], instructions
        elif kind == 'code':
            if node['name'] not in self.functions:
                self.error(node, 'unknown code function ' + node['name'])
            result = 'code', [['code', self.functions[node['name']]['id'], line]]
        elif kind == 'call':
            function = self.functions.get(node['name'], self.natives.get(node['name']))
            if function is None:
                self.error(node, 'undefined function ' + node['name'])
            if len(node['arguments']) != len(function['parameters']):
                self.error(node, 'wrong argument count for ' + node['name'])
            instructions = []
            for value, parameter in zip(node['arguments'], function['parameters']):
                value_type, code = self.expression(value)
                instructions.extend(self.coerce(value_type, parameter['type'], code, value))
            instructions.append(['call' if node['name'] in self.functions else 'native', function['id'], len(node['arguments']), line])
            result = function['returns'], instructions
        elif kind == 'unary':
            value_type, instructions = self.expression(node['value'])
            operator = node['operator']
            if operator == 'not':
                if value_type != 'boolean':
                    self.error(node, 'not requires boolean')
                instructions.append(['not', line])
            elif value_type not in ['integer', 'real']:
                self.error(node, 'numeric unary operator requires a number')
            elif operator == '-':
                instructions.append(['ineg' if value_type == 'integer' else 'rneg', line])
            result = value_type, instructions
        elif kind == 'binary':
            operator = node['operator']
            left_type, left = self.expression(node['left'])
            right_type, right = self.expression(node['right'])
            if operator in ['and', 'or']:
                if left_type != 'boolean' or right_type != 'boolean':
                    self.error(node, 'boolean operator requires booleans')
                shortcut, end = self.label(), self.label()
                instructions = left + [['jfalse' if operator == 'and' else 'jtrue', shortcut, line]] + right + [['jump', end, line], ['label', shortcut], ['const', 0 if operator == 'and' else 1, line], ['label', end]]
                result = 'boolean', instructions
            elif operator in ['+', '-', '*', '/']:
                if operator == '+' and left_type == right_type == 'string':
                    result = 'string', left + right + [['concat', line]]
                else:
                    if left_type not in ['integer', 'real'] or right_type not in ['integer', 'real']:
                        self.error(node, 'arithmetic requires numeric operands')
                    value_type = 'real' if 'real' in [left_type, right_type] else 'integer'
                    result = value_type, self.coerce(left_type, value_type, left, node) + self.coerce(right_type, value_type, right, node) + [[('r' if value_type == 'real' else 'i') + {'+': 'add', '-': 'sub', '*': 'mul', '/': 'div'}[operator], line]]
            else:
                numeric = left_type in ['integer', 'real'] and right_type in ['integer', 'real']
                if numeric:
                    compare_type = 'real' if 'real' in [left_type, right_type] else 'integer'
                    left = self.coerce(left_type, compare_type, left, node)
                    right = self.coerce(right_type, compare_type, right, node)
                else:
                    if operator not in ['==', '!='] or not (self.assignable(left_type, right_type) or self.assignable(right_type, left_type)):
                        self.error(node, 'incompatible comparison')
                    compare_type = 'identity'
                result = 'boolean', left + right + [['compare', compare_type, operator, line]]
        else:
            self.error(node, 'unknown expression kind')
        node['inferredType'] = result[0]
        return result

    def collect_locals(self, statements):
        for node in statements:
            if node['kind'] == 'local':
                row = node['declaration']
                self.check_type(row['type'])
                if row['name'] in self.locals:
                    self.error(node, 'duplicate local ' + row['name'])
                self.locals[row['name']] = {**row, 'scope': 'local', 'slot': len(self.locals)}
            elif node['kind'] in ['loop', 'debug']:
                self.collect_locals(node['body'])
            elif node['kind'] == 'if':
                for branch in node['branches']:
                    self.collect_locals(branch['body'])
                self.collect_locals(node['otherwise'])

    def store(self, row, value, index, node):
        instructions = []
        if row['array']:
            if index is None:
                self.error(node, 'array assignment requires index')
            kind, instructions = self.expression(index)
            if kind != 'integer':
                self.error(node, 'array index must be integer')
        elif index is not None:
            self.error(node, 'scalar assignment cannot have index')
        kind, code = self.expression(value)
        instructions.extend(self.coerce(kind, row['type'], code, value))
        instructions.append(['setarray' if row['array'] else 'set', row['scope'], row['slot'], node['line']])
        return instructions

    def statements(self, statements):
        result = []
        for node in statements:
            kind, line = node['kind'], node['line']
            if kind == 'local':
                declaration = node['declaration']
                if declaration['initial'] is not None:
                    result.extend(self.store(self.locals[declaration['name']], declaration['initial'], None, node))
            elif kind == 'set':
                row = self.variable(node['name'], node)
                if row.get('constant'):
                    self.error(node, 'assignment to constant ' + row['name'])
                result.extend(self.store(row, node['value'], node['index'], node))
            elif kind == 'call':
                value_type, instructions = self.expression(node['value'])
                result.extend(instructions)
                if value_type != 'nothing':
                    result.append(['pop', line])
            elif kind == 'return':
                value = node['value']
                if value is None:
                    if self.current['returns'] != 'nothing':
                        self.error(node, 'missing return value')
                    result.append(['return', 0, line])
                else:
                    value_type, instructions = self.expression(value)
                    result.extend(self.coerce(value_type, self.current['returns'], instructions, node))
                    result.append(['return', 1, line])
            elif kind == 'exitwhen':
                if not self.loop_ends:
                    self.error(node, 'exitwhen outside loop')
                value_type, instructions = self.expression(node['value'])
                if value_type != 'boolean':
                    self.error(node, 'exitwhen requires boolean')
                result.extend(instructions + [['jtrue', self.loop_ends[-1], line]])
            elif kind == 'loop':
                start, end = self.label(), self.label()
                self.loop_ends.append(end)
                result.extend([['label', start]] + self.statements(node['body']) + [['jump', start, line], ['label', end]])
                self.loop_ends.pop()
            elif kind == 'debug':
                end = self.label()
                result.extend([['jdebug', end, line]] + self.statements(node['body']) + [['label', end]])
            elif kind == 'if':
                end = self.label()
                for branch in node['branches']:
                    otherwise = self.label()
                    value_type, instructions = self.expression(branch['condition'])
                    if value_type != 'boolean':
                        self.error(node, 'if condition requires boolean')
                    result.extend(instructions + [['jfalse', otherwise, line]] + self.statements(branch['body']) + [['jump', end, line], ['label', otherwise]])
                result.extend(self.statements(node['otherwise']) + [['label', end]])
        return result

    def resolve(self, instructions):
        labels, position = {}, 0
        for instruction in instructions:
            if instruction[0] == 'label':
                labels[instruction[1]] = position
            else:
                position += 1
        result = []
        for instruction in instructions:
            if instruction[0] == 'label':
                continue
            if instruction[0] in ['jump', 'jfalse', 'jtrue', 'jdebug']:
                instruction[1] = labels[instruction[1]]
            result.append(instruction)
        return result

    def function(self, row):
        self.current = row
        self.locals = {}
        for parameter in row['parameters']:
            self.check_type(parameter['type'])
            self.locals[parameter['name']] = {**parameter, 'array': False, 'constant': False, 'scope': 'local', 'slot': len(self.locals)}
        self.collect_locals(row['body'])
        instructions = self.statements(row['body'])
        instructions.extend([['const', 0, row['line']], ['return', 1 if row['returns'] != 'nothing' else 0, row['line']]])
        return {'id': row['id'], 'name': row['name'], 'parameters': row['parameters'], 'returns': row['returns'], 'locals': [{key: value for key, value in variable.items() if key in ['name', 'type', 'array', 'slot']} for variable in self.locals.values()], 'instructions': self.resolve(instructions), 'source': row['source'], 'line': row['line'], 'constant': row.get('constant', False)}

    def compile(self):
        functions = [self.function(row) for row in self.functions.values()]
        self.current = {'source': 'initializers', 'name': '<globals>', 'returns': 'nothing'}
        self.locals = {}
        initializers = []
        for row in self.globals.values():
            if row['initial'] is not None:
                self.current['source'] = row['source']
                initializers.extend(self.store(row, row['initial'], None, row))
        roots = {row['id'] for row in functions if row['source'] in ['map', 'input']}
        required, visited, queue = set(), set(), list(roots)
        by_id = {row['id']: row for row in functions}
        def inspect(instructions):
            for instruction in instructions:
                if instruction[0] == 'native':
                    required.add(instruction[1])
                elif instruction[0] in ['call', 'code']:
                    queue.append(instruction[1])
        inspect(initializers)
        while queue:
            ident = queue.pop()
            if ident in visited:
                continue
            visited.add(ident)
            inspect(by_id[ident]['instructions'])
            body = self.functions[by_id[ident]['name']]['body']
            for name in re.findall(r'\bfunction (\w+)', json.dumps(body)):
                if name in self.functions:
                    queue.append(self.functions[name]['id'])
        native_list = list(self.natives.values())
        program = {'schema': 1, 'abi': 'jass-binary32-words-v1', 'sources': self.sources, 'types': self.types, 'globals': [{key: value for key, value in row.items() if key in ['name', 'type', 'array', 'constant', 'slot', 'source', 'line']} for row in self.globals.values()], 'strings': self.strings, 'natives': native_list, 'functions': functions, 'initializers': self.resolve(initializers), 'nativeRequirements': sorted(native_list[index]['name'] for index in required), 'runtimeReady': False, 'coverageScope': 'All map/input functions and reachable library calls; native adapters and native ability effects remain required.'}
        program['digest'] = sha(json.dumps(program, sort_keys=True, separators=(',', ':')).encode('utf8'))
        return program, self.ast


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + '\n')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path)
    parser.add_argument('--full-map', action='store_true')
    parser.add_argument('--output-dir', type=Path, default=ROOT / '.local/dota/jass')
    arguments = parser.parse_args()
    output = arguments.output_dir.resolve()
    if not output.is_relative_to(ROOT / '.local/dota'):
        raise ValueError('JASS output must remain inside .local/dota')
    output.mkdir(parents=True, exist_ok=True)
    if arguments.source:
        sources = [('input', arguments.source.read_bytes())]
    elif arguments.full_map:
        store = AssetStore(ROOT)
        sources = [(label, store.read(path)) for label, path in [('common', r'Scripts\common.j'), ('blizzard', r'Scripts\Blizzard.j'), ('map', r'scripts\war3map.j')]]
    else:
        raise ValueError('Select --source or --full-map')
    program, typed = Compiler(sources).compile()
    write_json(output / 'typed.json', typed)
    write_json(output / 'program.json', program)
    runtime = Path(os.path.relpath(ROOT / 'games/dota/build/jass-runtime.mjs', output)).as_posix()
    module = 'import { JassVm, realWord } from ' + json.dumps(runtime) + ';\n'
    module += 'export { JassVm, realWord };\n'
    module += 'export const program = ' + json.dumps(program, separators=(',', ':')) + ';\n'
    module += 'export const createVm = (native, options) => new JassVm(program, native, options);\n'
    (output / 'program.mjs').write_text(module)
    print(json.dumps({'functions': len(program['functions']), 'globals': len(program['globals']), 'natives': len(program['nativeRequirements']), 'runtimeReady': False, 'digest': program['digest']}))


if __name__ == '__main__':
    main()
