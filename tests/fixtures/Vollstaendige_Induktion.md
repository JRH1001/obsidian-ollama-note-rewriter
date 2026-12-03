#1_semester #höhere_mathematik_i #zusammenfassung %%folder-auto-tagger%%

#Zusammenfassung #Mitschrift

- Häufig Beweise für Aussagen, die von einer ganzen Zahl abhängen.

# Prinzip der vollständigen Induktion
- Aussagen A(n) für n ≥ n0 ∈ Z und es gelte
	- A(n0) ist wahr.
	- Für alle n ≥ n0 gilt: A(n) ⇒ A(n + 1).
	- -> Dann ist A(n) für alle n ∈ Z mit n ≥ n0 wahr
-  nicht konstruktiv ->liefert nicht die zu beweisende Behauptung.

# Fakultät:
- ![[Vollständige Induktion S15-1.png]]
- Fakultät von n Element in N0
- = Anzahl n elemente anzuordnen

# Binomialkoeffizient:
- ![[Vollständige Induktion S15-2.png]]
- Binomialkoeffizient für k, n ∈ N0, k ≤ n
- Anzahl Möglichkeiten k aus n Elementen bei egaler Reihenfolge, aber jedes Element nur einmal
- n! Alle Möglichkeiten
- (n-k)! -> rausrechnen der ungezogenen Elemente
- k! -> Rausrechnen der festgelegten Reihenfolge
- ![[Vollständige Induktion S15-3.png]]
	- alternative Schreibweise mit n! = n ⋅ (n − 1) ⋯ (n − k + 1) ⋅ (n − k)!
- ## Veralgemeinerung
	- ![[Vollständige Induktion S15-4.png]]
		- für reelles a(statt natürlichem) und natürlichem k
		- für k = 0: (α 0) = 1
	- ![[Vollständige Induktion S16-5.png]]
		- für natürliches k (mit 0) und reellem a
	- (n k) = 0 für n, k ∈ N0 mit k > n
	- ![[Vollständige Induktion S16-6.png]]

# Pascalsches Dreieck
- ![[Vollständige Induktion S16-7.png]]
	- Pascalsches Dreieck:
	- jede Zahl ist Summe der 2 oberen Zahlen
	- für binomische Formel (a+b)² = 1a²+2ab+1b²
- ![[Vollständige Induktion S17-8.png]]
- ![[Vollständige Induktion S17-9.png]]

# Binomialsatz
- ![[Vollständige Induktion S17-10.png]]

# Bernoulli-Ungleichung
- Zur Abschätzung großer Potenzen
- für natürliches N und x>=-1
- x ≥ 0: Ungleichung folgt direkt aus Binomialsatz.
- ![[Vollständige Induktion S18-11.png]]
	- Grundlage für (1+x)^n, da a über zwischenschritt (a*(1+b/a))^n ausgeklammert wird

# Absolutbetrag
- x ∈ R |x| ≥ 0
- |x| = |-x| ≥ x
- ![[Vollständige Induktion S18-12.png]]
- |xy| = |x| ⋅ |y|
- |x-a| ist Abstand von x und a; |x-a|<ε ⇔ x∈(a-ε, a+ε).
- Für x ∈ R gilt: |x| = max{x, -x}
- max{a1, ... an} ist größte Zahl einer Menge
- ## Dreiecksungleichung
	- Dreiecksungleichung: |x + y| ≤ |x| + |y|
	- |x| − |y| ≤ ||x| − |y|| ≤ |x + y|
	- ![[Vollständige Induktion S19-13.png]]
		- Beweis d. Dreiecksungleichung
	- ![[Vollständige Induktion S19-14.png]]
		- Betrag der Summe st kleiner gleich der Summe v. Beträgen

---
**Quelle:** [Höhere-Mathe-1_Skript_Hoehere-Mathe-1-HM1-Vorkursskript](zotero://open-pdf/library/items/EDLRDE9M) · Vorlesung vom 28.11.2026 · S. 12–19
