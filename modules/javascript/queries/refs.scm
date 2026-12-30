; Reference sites for the javascript module (plan 02-13, D-06). Capture vocabulary: src/grammar-engine/extract.ts.
; The extractor keeps a site only when its name is a top-level definition, an import binding or an export name of the
; same file (or the property of a member call, or a name read from a variable that holds a module), and never a
; declaration's own name, so these patterns may be broad.
; Every identifier position is covered by exactly one `reference.*` pattern, so a site has one kind. A `member.name`
; pattern may cover the property of a member call as well: the two give one site. JavaScript has no type
; positions, so there is no type reference here.

; --- calls and constructions ---
(call_expression
  function: (identifier) @reference.call)

(new_expression
  constructor: (identifier) @reference.new)

; --- member calls: the property, whatever it is called on ---
(call_expression
  function: (member_expression
    property: (property_identifier) @reference.member))

; --- members read from a variable: a site only when the variable holds a module ---
(member_expression
  object: (identifier) @member.object
  property: (property_identifier) @member.name)

; --- destructuring: a key taken out of a variable, with the name it gets (`member.local`); a key that is taken apart
; further gets none ---
(variable_declarator
  name: (object_pattern
    (shorthand_property_identifier_pattern) @member.name @member.local)
  value: (identifier) @member.object)

(variable_declarator
  name: (object_pattern
    (object_assignment_pattern
      left: (shorthand_property_identifier_pattern) @member.name @member.local))
  value: (identifier) @member.object)

(variable_declarator
  name: (object_pattern
    (pair_pattern
      key: (property_identifier) @member.name
      value: (identifier) @member.local))
  value: (identifier) @member.object)

(variable_declarator
  name: (object_pattern
    (pair_pattern
      key: (property_identifier) @member.name
      value: (assignment_pattern
        left: (identifier) @member.local)))
  value: (identifier) @member.object)

(variable_declarator
  name: (object_pattern
    (pair_pattern
      key: (property_identifier) @member.name
      value: [
        (object_pattern)
        (array_pattern)
        (assignment_pattern left: [(object_pattern) (array_pattern)])
      ]))
  value: (identifier) @member.object)

; --- heritage: class extends ---
(class_heritage
  (identifier) @reference.heritage)

; --- reads: an identifier in an expression position ---
(arguments (identifier) @reference.read)
(array (identifier) @reference.read)
(pair value: (identifier) @reference.read)
(spread_element (identifier) @reference.read)
(parenthesized_expression (identifier) @reference.read)
(template_substitution (identifier) @reference.read)
(expression_statement (identifier) @reference.read)
(return_statement (identifier) @reference.read)
(throw_statement (identifier) @reference.read)
(yield_expression (identifier) @reference.read)
(await_expression (identifier) @reference.read)
(unary_expression argument: (identifier) @reference.read)
(sequence_expression (identifier) @reference.read)
(binary_expression left: (identifier) @reference.read)
(binary_expression right: (identifier) @reference.read)
(assignment_expression right: (identifier) @reference.read)
(augmented_assignment_expression right: (identifier) @reference.read)
(variable_declarator value: (identifier) @reference.read)
(arrow_function body: (identifier) @reference.read)
(ternary_expression condition: (identifier) @reference.read)
(ternary_expression consequence: (identifier) @reference.read)
(ternary_expression alternative: (identifier) @reference.read)
(member_expression object: (identifier) @reference.read)
(subscript_expression object: (identifier) @reference.read)
(subscript_expression index: (identifier) @reference.read)
(for_in_statement right: (identifier) @reference.read)
(shorthand_property_identifier) @reference.read
