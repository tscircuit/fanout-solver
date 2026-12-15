/**
 * Thrown by `routeLocalSignalDogbones` when the escape vias of a component
 * have no collision-free assignment to the via sites around its pads. A
 * caller with another way to place those vias catches this error; every
 * other failure of the function is a plain `Error`.
 */
export class NoLocalDogboneAssignmentError extends Error {
  constructor() {
    super("No collision-free local dogbone assignment")
    this.name = "NoLocalDogboneAssignmentError"
  }
}
