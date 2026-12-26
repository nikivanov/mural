#ifndef Tilt_h
#define Tilt_h
#include <cmath>

// Inclination gamma [rad] at which the bot hangs still, for the belt angles phi_L and phi_R [rad], the
// belt forces F_L and F_R and the gravity force F_G [N]. d_t is the distance of the belts' tangent
// points and d_m the distance of the center of mass from the line connecting them [mm].
// The torques around the middle of that line cancel out:
//   d_t/2 * sin(phi_R + gamma) * F_R - d_t/2 * sin(phi_L - gamma) * F_L + d_m * sin(gamma) * F_G = 0
// Expanding the sines leaves only terms with sin(gamma) and cos(gamma), so it can be solved directly.
inline double getEquilibriumTilt(double phi_L, double phi_R, double F_L, double F_R, double F_G, double d_t, double d_m) {
    const double s = d_t / 2.0;
    return atan2(s * (F_L * sin(phi_L) - F_R * sin(phi_R)),
                 s * (F_L * cos(phi_L) + F_R * cos(phi_R)) + d_m * F_G);
}

#endif
