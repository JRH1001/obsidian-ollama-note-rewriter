#1_semester #höhere_mathematik_i #zusammenfassung %%folder-auto-tagger%%

#Mathe #Zusammenfassung #Semster_1 

# Grundidee:
- Fläche zwischen Funktionsgraph u. x-Achse durch kleine Rechtecke
- F(x) − F(x0) ≈ (x − x0) ⋅ f(x0) wenn x u. x0 dicht beeinander liegen
- ![[Pasted image 20261102151238.png]]

# Definition:
- ## Stammfunktion
	- I ⊂ R ein Intervall
	- f ∶ I → R eine Funktion
	- F ist **Stammfunktion** od. **unbestimmtes Integral** von f, wenn F:
		- differenzierbar und
		- alle x ∈ I F′(x) = f(x)
	- Schreibweise: 
	  $$
	  F(x)= \int f(x) dx
	  $$
  - ## Hinweise:
	  - Stammfunktionen nicht eindeutig -> für beliebiges c: G(x) = F(x)+c ebenfalls Stammfunktion von f
	  - Umgekehrt: F-G = konstant 
- ## Identitätssatz für differenzierbare Funktionen:
	- Sind F, G auf I identifizierbar mit F'(x) = G'(x) für alle x ∈ I
	- -> G(x) = F(x)+c für festes c ∈ R 
	- Ist zusätzlich F(x0) = G(x0) für ein x0 ∈ I -> F(x) = G(x)
- ## 1. Hauptsatz d. Differenzial- und Integralrechnung:
	- jede Stetige Funktion f: [a, b] -> R besitzt eine Stammfunktion (a, b ∈ R, a ≤ b)
- ## 2. Hauptsatz der Differenzial- und Intergralrechnung:
	- Interpretation ${}\int_{a}^{b}f(x)dx{}$ als Fläche zwischen Graph u. x-Achse unter Vorzeichenberücksichtigung:
	- ${}\int_{a}^{b}f(x)dx = F(b)-F(a){}$
	- = bestimmtes Integral von f mit beliebiger Stammfunktion F von f
- ## Umkehrung:
	- $${}\int_{a}^{b}f(x)dx = -\int_{b}^{a}f(x)dx{}$$
- ## Notation:
	- $${}\int_{a}^{b}f(x)dx = [F(x)]_{a}^{b} = F(b)-F(a){}$$
# Stammfunktionen elementarer Funktionen:
- ![[Pasted image 20261102155700.png]]
- ![[Pasted image 20261102155742.png]]


# Eigenschaften:
- wenn alle autretende Integrale existieren (weil bspw. f, g stetig sind) gilt für a, b, α ∈ R, a ≤ b:
- ![[Pasted image 20261102161919.png]]


# Herleitung:
- ## Partielle Integration:
	- Es seien a, b ∈ R, a ≤ b, und f, g ∶ [a, b] → R stetig differenzierbar
	- Gegenstück d. Produktregel
	- $$
	  \int_{a}^{b} f(x)g'(x)dx = [f(x)g(x)]_{a}^{b} - \int_{a}^{b}f'(x)g(x)dx
	  $$
	- mehrfache Integration zur Stammfunktion möglich, allerdings aufpassen, vorherigen Schritt nicht rückgängig zu machen
- ## Substitionsregel:
	- Gegenstück d. Kettenregel
	- g ∶ [a, b] → [c, d] und f ∶ [c, d] → R stetig differenzierbare Funktionen
	- $$
	  \int_{a}^{b}f(g(t))g'(t) dt = \int_{g(a)}^{g(b)} f(x) dx
	  $$
	- ### Notation:
		- $$
\int_{a}^{b}f(g(t))g'(t)dt =_{dx = g'(t)dt}^{x=g(t)} \int_{g(a)}^{g(b)} f(x) dx
$$
		- x = x(t) = g(t) ${}\frac{dx}{dt}= g'(t){}$
	- ### Bemerkung:
		- für rationale Funktionen (Quotienten mit Polynomen) -> allgemeine Methode mittels Partialbruchzerlegung
		- Aus Ableitungsregeln -> Rechenregel für bestimmte Integrale gelten auch für unbestimmte Integrale
	- ### Beweis: 
		- ![[Pasted image 20261102164408.png]]