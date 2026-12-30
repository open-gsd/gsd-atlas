/**
 * The TypeScript 7 side of relation extraction (plan 06-24): what relations.ts does for 6.x, through the checker of a
 * project the native program holds. Which relations there are and which are dropped is the same; see relations.ts.
 *
 * The one difference in the answers is the compiler's own: in a JavaScript file 7.x reads a JSDoc `@implements` tag as
 * the class's heritage clause, so it gives an `implements` relation where 6.x gives none.
 *
 * This file never loads the compiler: `worker-7.ts` passes the loaded modules in.
 */
import type * as Ast from 'typescript-7/ast';
import type * as AstIs from 'typescript-7/ast/is';
import type * as Sync from 'typescript-7/sync';
import type { Target } from './protocol.ts';
import { relationSet } from './relations.ts';
import type { FoundRelation, RelationName } from './relations.ts';

export interface SevenRelationHelpers {
  /** `typescript/ast` and `typescript/ast/is` of the project. */
  readonly ast: typeof Ast;
  readonly is: typeof AstIs;
  /** The target of a declaration's name token, or undefined when it is outside the worktree, in a library or has no identifier name. */
  targetOf(declaration: Ast.Node): Target | undefined;
  /** The most declarations reported for one heritage type. */
  readonly maxDeclarations: number;
}

/** The relations of the classes and interfaces declared in each file of `files`, one list for each file. */
export function collectRelationsSeven(project: Sync.Project, files: readonly Ast.SourceFile[], helpers: SevenRelationHelpers): FoundRelation[][] {
  const { ast, is } = helpers;
  const { checker } = project;

  const declarationsOf = (symbol: Sync.Symbol | undefined): Ast.Node[] => (symbol?.declarations ?? []).flatMap((handle) => handle.resolve(project) ?? []);

  /** The class and interface declarations a type is made of: one for a class or an interface, several for an intersection (a mixin). */
  const declarationsOfType = (type: Sync.Type): Ast.Node[] => {
    const parts = type.isIntersectionType() ? type.getTypes() : [type];
    const named = parts
      .flatMap((part) => declarationsOf(part.getSymbol()))
      .filter((declaration) => (is.isClassDeclaration(declaration) || is.isInterfaceDeclaration(declaration)) && declaration.name !== undefined);
    return named.slice(0, helpers.maxDeclarations);
  };

  const ofFile = (file: Ast.SourceFile): FoundRelation[] => {
    const { found, add } = relationSet();

    const heritage = (node: Ast.ClassDeclaration | Ast.InterfaceDeclaration): void => {
      const from = helpers.targetOf(node);
      if (from === undefined) return;
      for (const clause of node.heritageClauses ?? []) {
        const relation: RelationName = clause.token === ast.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
        for (const type of clause.types) {
          for (const declaration of declarationsOfType(checker.getTypeAtLocation(type))) add(from, helpers.targetOf(declaration), relation);
        }
      }
    };

    /** The name of a member that a subclass can override (a named, non-static method, property or accessor), else undefined. */
    const overridable = (member: Ast.ClassElement): string | undefined => {
      if (!(is.isMethodDeclaration(member) || is.isPropertyDeclaration(member) || is.isGetAccessorDeclaration(member) || is.isSetAccessorDeclaration(member))) return undefined;
      if (!is.isIdentifier(member.name) || (member.modifiers ?? []).some((modifier) => modifier.kind === ast.SyntaxKind.StaticKeyword)) return undefined;
      return member.name.text;
    };

    /** True for a member declared in the body of a class: an interface merged into the class is no base class member. */
    const isClassMember = (declaration: Ast.Node): boolean =>
      is.isClassLikeDeclaration(declaration.parent) &&
      (is.isMethodDeclaration(declaration) || is.isPropertyDeclaration(declaration) || is.isGetAccessorDeclaration(declaration) || is.isSetAccessorDeclaration(declaration));

    const overrides = (node: Ast.ClassDeclaration): void => {
      const classType = checker.getTypeAtLocation(node);
      if (!classType.isClassOrInterface()) return;
      const bases = checker.getBaseTypes(classType);
      if (bases.length === 0) return;
      for (const member of node.members) {
        const name = overridable(member);
        if (name === undefined) continue;
        const from = helpers.targetOf(member);
        if (from === undefined) continue;
        for (const base of bases) {
          for (const declaration of declarationsOf(checker.getPropertyOfType(base, name))) {
            if (isClassMember(declaration)) add(from, helpers.targetOf(declaration), 'overrides');
          }
        }
      }
    };

    const visit = (node: Ast.Node): undefined => {
      if (is.isClassDeclaration(node) && node.name !== undefined) {
        heritage(node);
        overrides(node);
      } else if (is.isInterfaceDeclaration(node)) {
        heritage(node);
      }
      node.forEachChild(visit);
    };
    visit(file);
    return found;
  };

  return files.map(ofFile);
}
