// Windows release derlemelerinde ek konsol penceresini gizle.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    iii_world_war_lib::run()
}
