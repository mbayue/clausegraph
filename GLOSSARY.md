# ClauseGraph

A local-first contract intelligence domain that models multi-document legal agreements as a structural knowledge graph to detect cross-document contradictions, override chains, and drafting defects—local-first by default, never sending private documents to external services unless the user explicitly enables an external AI provider.

## Language

### Contract Structure

**Contract Bundle**:
A cohesive set of related legal documents governed by a shared hierarchy of precedence (for example, an MSA, SOW, DPA, and Addendum).
_Avoid_: Folder, project, workspace, pack

**Document**:
A single legal instrument within a Contract Bundle, assigned a numeric precedence tier where a higher number overrides a lower number when conflicts arise.
_Avoid_: File, agreement, contract

**Clause**:
An individually numbered or titled section inside a Document that states obligations, definitions, or numeric parameters such as liability caps or notice periods.
_Avoid_: Paragraph, provision, article, chunk

**Defined Term**:
A capitalized term explicitly given a binding meaning by a Clause in a Document, which other Clauses across the Contract Bundle rely upon.
_Avoid_: Glossary entry, keyword, variable, entity

**Missing Section**:
A placeholder node representing a section identifier cited by a Clause that does not exist in the Contract Bundle or was struck by a higher-precedence Document.
_Avoid_: Broken link, dead ref, null clause

### Contradiction Detection

**Trap**:
A deterministic legal or structural defect uncovered by a Cypher or hybrid vector-graph query across a Contract Bundle, carrying a severity level and the exact subgraph path that proves it.
_Avoid_: Issue, warning, alert, bug, hallucination

**Shadow Definition Override**:
A multi-hop Trap where a higher-precedence Clause amends a Defined Term that is silently relied upon by a downstream Clause in another Document.
_Avoid_: Indirect edit, term drift

**Precedence Clash**:
A Trap where two Clauses in Documents of different precedence tiers state conflicting numeric or jurisdictional terms without an explicit amendment relationship.
_Avoid_: Value mismatch, conflict

**Dangling Citation**:
A Trap where a Clause cites a section identifier that resolves to a Missing Section.
_Avoid_: Broken citation, dead reference

**Silent Semantic Contradiction**:
A hybrid vector-graph Trap where two Clauses in different Documents have high semantic similarity, no explicit amendment or citation edge between them, and divergent terms or numeric parameters.
_Avoid_: Duplicate clause, fuzzy conflict

**Undefined Term Risk**:
A Trap where a Clause uses a capitalized term that has no defining Clause anywhere in the Contract Bundle.
_Avoid_: Unknown term, missing definition

### Simulation

**Redline Mutation**:
A hypothetical edit applied during a What-If simulation—such as striking a Clause, reverting an amended Defined Term, or adjusting a numeric parameter—without altering the baseline Contract Bundle.
_Avoid_: Edit, patch, diff

**What-If Simulation**:
An ephemeral re-evaluation of the Trap suite against a temporary graph clone containing one or more Redline Mutations, returning the exact set of resolved and newly introduced Traps.
_Avoid_: Sandbox, dry run, preview

### Exploration

**Hybrid Context Search**:
A natural-language lookup across a Contract Bundle that combines semantic vector similarity with one-hop structural graph traversal to surface both directly matching Clauses and the terms or sections connected to them.
_Avoid_: Full-text search, keyword lookup, RAG

**Conflict Comparison**:
A paired view of two or more Clauses involved in a single Trap that highlights their differing numeric, jurisdictional, or definitional obligations side by side.
_Avoid_: Diff modal, split view

### Optional AI

**Embedding Profile**:
The vectorization strategy—either deterministic legal-concept or local neural—used to populate the graph's semantic vector index for Hybrid Context Search and Silent Semantic Contradiction detection.
_Avoid_: Model, vectorizer, encoder

**Trap Advisory**:
An optional, AI-generated plain-English risk summary, negotiation talking point, and suggested redline wording grounded strictly in a graph-proven Trap and its involved Clauses; it never creates, hides, or alters Trap detection or severity.
_Avoid_: AI verdict, LLM trap, auto-redline

