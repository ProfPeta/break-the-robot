# Simulation and safety

**Break the Robot is a physics simulation of a robot, made for entertainment.**

- It is not a tool for controlling, testing or validating a real robot, and it must not be used for that.
- It says nothing about how safe, stable or robust any real robot is. The simulated robot is a model. Its masses,
  contacts, friction, motors, delays and sensors are simplified and tuned for a game, and the thrown items are
  deliberately much heavier than their real counterparts (see `BALANCE.md`).
- The ways of knocking the robot over that you find in the game (pushes, wind, slippery floor, thrown objects,
  a vacuum cleaner) have **not** been tried on hardware and are not validated for it.
- **Do not try them on a real robot.** A real robot can fall, break, or hurt the people around it. A fall of a
  humanoid robot can cause damage and injury, to the robot, to property and to bystanders.
- The walking policy is a trained neural network from a third party, run here only inside the simulation. Nothing in
  this project makes it safe, or supported, for use on a robot.

The project is provided "as is", without warranty of any kind (see the Apache-2.0 `LICENSE`, sections 7 and 8).

Unofficial project. Not affiliated with or endorsed by Unitree.
