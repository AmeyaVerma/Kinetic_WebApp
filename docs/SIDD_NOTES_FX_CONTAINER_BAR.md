# Fedrex job order bar: container instead of ship (20 Dec)

Siddharth: "rather than a ship in this animation, add a container".

- `LifecycleVesselLine` takes a new `vehicle` prop ('ship' default, or 'container').
- Only the Fedrex job order page (`src/pages/cfs/CfsJobOrderPage.tsx`) passes `vehicle="container"`. RKS and Kinetic keep the ship.
- The container is a 40 ft box drawn in the logo colours: coral sides (`--fx-coral`), a shaded door end with door bars, an amber roof (`--fx-amber`), ribs along the side. Both vars already switch for light and dark in `fedrex-glass.css`.
- Everything else is unchanged: same track, waves and cranes, same move (1.2 s forward, 1.6 s back), splash, bob, hold flag, cancelled mark, late badge and confetti. Reduce animations still makes the move instant and stops the bob.
